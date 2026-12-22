/**
 * 28. aşama: şube kioskları ve dönen QR ile giriş-çıkış, gerçek PostgreSQL
 * ve kısıtlı uygulama rolüyle uçtan uca.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { qrKeyFromEnv, QR_STEP_SEC, signQr } from '../src/workforce/kiosk-qr';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

interface Person {
  token: string;
  membershipId: string;
}

describe('kiosk ve QR ile giriş-çıkış', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let staff: Person; // Merkez personeli
  let kadikoyStaff: Person;
  let kadikoyMgr: Person; // yalnızca Kadıköy'ün müdürü
  let db: Client;

  const server = () => app.getHttpServer();
  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const kiosk = (deviceToken?: string) => {
    const r = request(server()).get('/kiosk/qr');
    return deviceToken ? r.set('Authorization', `Bearer ${deviceToken}`) : r;
  };

  async function invite(roleName: string, units: object[]): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('personel'), roleId: role.id, units }).expect(201);
    const acc = await request(server())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: `${roleName} Kişi`, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  /** Kiosk ekler, eşleştirir ve cihaz anahtarını döndürür. */
  async function pairedKiosk(owner: SignedUp, branchId: string, name = 'Kapı tableti') {
    const created = await as(app, owner.token, owner.accountId).post('/kiosks').send({ branchId, name }).expect(201);
    const paired = await request(server()).post('/kiosk/pair').send({ code: created.body.pairingCode }).expect(200);
    return { id: created.body.kiosk.id as string, deviceToken: paired.body.deviceToken as string };
  }

  /** Kişinin açık kaydını geçmişe çeker (art arda okutma korumasını aşmak için). */
  async function ageOpenRecord(membershipId: string, minutes: number) {
    await db.query(
      `UPDATE attendance_records SET clock_in_at = clock_in_at - make_interval(mins => $2) WHERE membership_id = $1 AND clock_out_at IS NULL`,
      [membershipId, minutes],
    );
  }

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'A Kafe');
    B = await signup(app, 'B Restoran');
    const branch = await api(A)
      .post('/branches')
      .send({ businessId: A.businessId, name: 'Kadıköy', latitude: 40.9903, longitude: 29.0287, geofenceRadiusM: 100 })
      .expect(201);
    kadikoyId = branch.body.id;
    staff = await invite('Personel', [{ branchId: A.branchId }]);
    kadikoyStaff = await invite('Personel', [{ branchId: kadikoyId }]);
    kadikoyMgr = await invite('Şube Müdürü', [{ branchId: kadikoyId }]);
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  describe('kiosk yönetimi ve eşleştirme', () => {
    it('yönetici kiosk ekler; tek kullanımlık kodla cihaz eşleşir ve QR gösterir', async () => {
      const created = await api(A).post('/kiosks').send({ branchId: A.branchId, name: 'Kasa yanı' }).expect(201);
      expect(created.body.kiosk).toMatchObject({ name: 'Kasa yanı', branchName: 'Merkez', status: 'PAIRING' });
      expect(created.body.pairingCode).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);

      // Kod küçük harf ve boşlukla da kabul edilir; ikinci kez kullanılamaz.
      const code = created.body.pairingCode.toLowerCase().replace('-', ' ');
      const paired = await request(server()).post('/kiosk/pair').send({ code }).expect(200);
      expect(paired.body.deviceToken).toMatch(/^ikk_/);
      expect(paired.body.kiosk).toMatchObject({ name: 'Kasa yanı', branchName: 'Merkez', businessName: 'A Kafe' });
      const again = await request(server()).post('/kiosk/pair').send({ code }).expect(400);
      expect(again.body.code).toBe('KIOSK_PAIRING_INVALID');

      const qr = await kiosk(paired.body.deviceToken).expect(200);
      // Kiosk anahtarı kişi oturumu gibi yenilenmez.
      const refused = await request(app.getHttpServer()).post('/auth/session/renew').set('Authorization', `Bearer ${paired.body.deviceToken}`).expect(401);
      expect(refused.body.code).toBeUndefined();
      expect(qr.body.token).toMatch(/^K1\./);
      expect(qr.body.url).toContain(`/m/qr#${qr.body.token}`);
      expect(qr.body.svg).toContain('<svg');
      expect(qr.body.kiosk).toMatchObject({ name: 'Kasa yanı', branchName: 'Merkez' });
      expect(new Date(qr.body.refreshAt).getTime()).toBeLessThanOrEqual(Date.now() + QR_STEP_SEC * 1000);

      const list = await api(A).get('/kiosks').expect(200);
      const row = list.body.find((k: any) => k.id === created.body.kiosk.id);
      expect(row).toMatchObject({ status: 'PAIRED', pairingExpiresAt: null });
      expect(row.tokenPrefix).toMatch(/^ikk_/);
      expect(JSON.stringify(list.body)).not.toContain(paired.body.deviceToken);
    });

    it('anahtarsız ya da uydurma anahtarla QR alınamaz', async () => {
      const none = await kiosk().expect(401);
      expect(none.body.code).toBe('KIOSK_NOT_PAIRED');
      await kiosk('ikk_uydurma').expect(401);
      await request(server()).post('/kiosk/pair').send({ code: 'AAAA-BBBB' }).expect(400);
    });

    it('süresi geçmiş eşleştirme kodu reddedilir', async () => {
      const created = await api(A).post('/kiosks').send({ branchId: A.branchId, name: 'Eski kod' }).expect(201);
      await db.query(`UPDATE kiosk_devices SET pairing_expires_at = now() AT TIME ZONE 'UTC' - interval '1 minute' WHERE id = $1`, [created.body.kiosk.id]);
      await request(server()).post('/kiosk/pair').send({ code: created.body.pairingCode }).expect(400);
      await api(A).post(`/kiosks/${created.body.kiosk.id}/revoke`).expect(200);
    });

    it('yeni kod üretmek eski cihazın bağlantısını koparır; kaldırılan kiosk QR gösteremez', async () => {
      const k = await pairedKiosk(A, A.branchId, 'Yenilenecek');
      await kiosk(k.deviceToken).expect(200);
      const fresh = await api(A).post(`/kiosks/${k.id}/pairing-code`).expect(201);
      expect(fresh.body.kiosk.status).toBe('PAIRING');
      await kiosk(k.deviceToken).expect(401);
      const paired = await request(server()).post('/kiosk/pair').send({ code: fresh.body.pairingCode }).expect(200);
      await kiosk(paired.body.deviceToken).expect(200);
      await api(A).patch(`/kiosks/${k.id}`).send({ name: 'Arka kapı' }).expect(200);
      const revoked = await api(A).post(`/kiosks/${k.id}/revoke`).expect(200);
      expect(revoked.body.status).toBe('REVOKED');
      await kiosk(paired.body.deviceToken).expect(401);
      const list = await api(A).get('/kiosks').expect(200);
      expect(list.body.some((x: any) => x.id === k.id)).toBe(false);
    });

    it('şube müdürü yalnızca kendi şubesinin kiosklarını yönetir; personel ve başka hesap hiç göremez', async () => {
      await api(kadikoyMgr).post('/kiosks').send({ branchId: A.branchId, name: 'Olmaz' }).expect(403);
      const own = await api(kadikoyMgr).post('/kiosks').send({ branchId: kadikoyId, name: 'Kadıköy kapı' }).expect(201);
      const mgrList = await api(kadikoyMgr).get('/kiosks').expect(200);
      expect(mgrList.body.every((k: any) => k.branchId === kadikoyId)).toBe(true);
      expect(mgrList.body.length).toBeGreaterThan(0);
      const merkez = (await api(A).get('/kiosks').expect(200)).body.find((k: any) => k.branchId === A.branchId);
      await api(kadikoyMgr).post(`/kiosks/${merkez.id}/revoke`).expect(403);
      await api(staff).get('/kiosks').expect(403);
      await api(B, B).post(`/kiosks/${own.body.kiosk.id}/revoke`).expect(404);
      expect((await api(B, B).get('/kiosks').expect(200)).body).toEqual([]);
    });
  });

  describe('personelin QR okutması', () => {
    let merkez: { id: string; deviceToken: string };
    let kadikoy: { id: string; deviceToken: string };
    const current = async (k: { deviceToken: string }) => (await kiosk(k.deviceToken).expect(200)).body as { token: string; url: string };

    beforeAll(async () => {
      merkez = await pairedKiosk(A, A.branchId, 'Merkez kapı');
      kadikoy = await pairedKiosk(A, kadikoyId, 'Kadıköy kapı 2');
    });

    it('okutunca giriş, tekrar okutunca çıkış; konum çemberi istenmez', async () => {
      const qr = await current(merkez);
      const inRes = await api(staff).post('/attendance/qr').send({ token: qr.url }).expect(200);
      expect(inRes.body.action).toBe('in');
      expect(inRes.body.record).toMatchObject({ branchName: 'Merkez', clockInMethod: 'QR', clockOutAt: null, source: 'SELF' });

      // Kamera kodu art arda okursa giriş çıkışa dönmez.
      const dup = await api(staff).post('/attendance/qr').send({ token: qr.token }).expect(409);
      expect(dup.body.code).toBe('QR_DUPLICATE');

      await ageOpenRecord(staff.membershipId, 5);
      const outRes = await api(staff).post('/attendance/qr').send({ token: (await current(merkez)).token }).expect(200);
      expect(outRes.body.action).toBe('out');
      expect(outRes.body.record).toMatchObject({ clockInMethod: 'QR', clockOutMethod: 'QR' });

      // Çıkıştan hemen sonra yeniden okutma yeni giriş açmaz; açıkça "giriş" denirse açar.
      const dup2 = await api(staff).post('/attendance/qr').send({ token: (await current(merkez)).token }).expect(409);
      expect(dup2.body.code).toBe('QR_DUPLICATE');
      const explicitIn = await api(staff).post('/attendance/qr').send({ token: (await current(merkez)).token, action: 'in' }).expect(200);
      expect(explicitIn.body.action).toBe('in');
      const explicitOut = await api(staff).post('/attendance/qr').send({ token: (await current(merkez)).token, action: 'out' }).expect(200);
      expect(explicitOut.body.action).toBe('out');

      const records = await db.query(`SELECT clock_in_kiosk_id, clock_out_kiosk_id FROM attendance_records WHERE membership_id = $1`, [staff.membershipId]);
      expect(records.rows.every((r) => r.clock_in_kiosk_id === merkez.id && r.clock_out_kiosk_id === merkez.id)).toBe(true);
    });

    it('moladayken QR ile çıkış molayı da bitirir (29. aşama)', async () => {
      await api(staff).post('/attendance/qr').send({ token: (await current(merkez)).token, action: 'in' }).expect(200);
      await ageOpenRecord(staff.membershipId, 30);
      await api(staff).post('/attendance/break/start').send({}).expect(201);
      const out = await api(staff).post('/attendance/qr').send({ token: (await current(merkez)).token, action: 'out' }).expect(200);
      expect(out.body.action).toBe('out');
      expect(out.body.record.openBreak).toBeNull();
      expect(out.body.record.breaks).toHaveLength(1);
      expect(out.body.record.breaks[0].endedAt).not.toBeNull();
      const open = await db.query(`SELECT count(*)::int AS n FROM attendance_breaks WHERE membership_id = $1 AND ended_at IS NULL`, [staff.membershipId]);
      expect(open.rows[0].n).toBe(0);
    });

    it('konum çemberli şubede de kod yeterli; konum gelirse kaydedilir', async () => {
      const qr = await current(kadikoy);
      const res = await api(kadikoyStaff).post('/attendance/qr').send({ token: qr.token, latitude: 41.0003, longitude: 29.0287 }).expect(200);
      expect(res.body.action).toBe('in');
      expect(res.body.record.clockInDistanceM).toBeGreaterThan(1000);
      await ageOpenRecord(kadikoyStaff.membershipId, 5);
      // Uygulamadaki düğmeyle çıkış da çalışmaya devam eder.
      const out = await api(kadikoyStaff).post('/attendance/clock-out').send({}).expect(201);
      expect(out.body).toMatchObject({ clockInMethod: 'QR', clockOutMethod: 'APP' });
    });

    it('çalışmadığı şubenin kodu, başka hesabın kodu, süresi geçmiş ve sahte kod reddedilir', async () => {
      const other = await api(staff).post('/attendance/qr').send({ token: (await current(kadikoy)).token }).expect(403);
      expect(other.body.code).toBe('QR_OTHER_BRANCH');

      const bKiosk = await pairedKiosk(B, B.branchId, 'B kapı');
      const bOwner = await api(A).post('/attendance/qr').send({ token: (await current(bKiosk)).token }).expect(403);
      expect(bOwner.body.code).toBe('QR_OTHER_ACCOUNT');

      const old = signQr(qrKeyFromEnv(), merkez.id, Date.now() - 3 * QR_STEP_SEC * 1000);
      const expired = await api(staff).post('/attendance/qr').send({ token: old.token }).expect(400);
      expect(expired.body.code).toBe('QR_EXPIRED');

      const forged = signQr(Buffer.alloc(32, 1), merkez.id, Date.now());
      expect((await api(staff).post('/attendance/qr').send({ token: forged.token }).expect(400)).body.code).toBe('QR_INVALID');
      expect((await api(staff).post('/attendance/qr').send({ token: 'https://ornek.test/baska-bir-sey' }).expect(400)).body.code).toBe('QR_INVALID');
    });

    it('açık giriş başka şubedeyse QR çıkış yapmaz; kaldırılan kioskun kodu geçmez', async () => {
      // Hesap sahibi birimsiz: bütün şubelerde çalışır.
      await api(A).post('/attendance/clock-in').send({ branchId: A.branchId }).expect(201);
      const elsewhere = await api(A).post('/attendance/qr').send({ token: (await current(kadikoy)).token }).expect(409);
      expect(elsewhere.body.code).toBe('OPEN_ELSEWHERE');
      await api(A).post('/attendance/clock-out').send({}).expect(201);

      const temp = await pairedKiosk(A, A.branchId, 'Geçici');
      const token = (await current(temp)).token;
      await api(A).post(`/kiosks/${temp.id}/revoke`).expect(200);
      const res = await api(staff).post('/attendance/qr').send({ token }).expect(400);
      expect(res.body.code).toBe('QR_KIOSK_REVOKED');
    });

    it('yönetici listesinde yöntem görünür', async () => {
      const list = await api(A).get(`/attendance?branchId=${A.branchId}`).expect(200);
      const qrRows = list.body.filter((r: any) => r.membershipId === staff.membershipId);
      expect(qrRows.length).toBeGreaterThan(0);
      expect(qrRows.every((r: any) => r.clockInMethod === 'QR')).toBe(true);
    });
  });
});
