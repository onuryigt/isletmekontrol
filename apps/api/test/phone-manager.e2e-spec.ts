/**
 * 53. aşama: telefonda yönetici ekranlarının yeni uçları. Profil fotoğrafı
 * (/me/avatar), yöneticinin "Durum" özeti ve canlı personel durumu
 * (/overview/mobile/*), haftalık kişisel özet (/me/weekly-summary) ve
 * pazartesi bildirimi; başka hesabın bu verilere erişemediği.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { WeeklySummaryService } from '../src/workforce/weekly-summary.service';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(48, 3)]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]), Buffer.alloc(64, 1)]);

/** İstanbul saatiyle (UTC+3) bir günün saati. */
const ist = (day: string, hm: string) => new Date(`${day}T${hm}:00+03:00`).toISOString();
/** Şu an yerel saati 12:00-12:59 olan dilim: "bir saat önce başlayan vardiya" test ne zaman koşarsa koşsun aynı günde kalır. */
const noonZone = () => {
  const ahead = 12 - new Date().getUTCHours();
  return ahead === 0 ? 'Etc/GMT' : `Etc/GMT${ahead > 0 ? '-' : '+'}${Math.abs(ahead)}`;
};
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

interface Person {
  token: string;
  membershipId: string;
}

describe('telefonda yönetici ekranları (53. aşama)', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let ali: Person;
  let veli: Person;
  let mgr: Person;

  const api = (p: { token: string }, account: SignedUp | null = A) => as(app, p.token, account ? account.accountId : undefined);

  async function invite(roleName: string, units: object[], name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('tel'), roleId: role.id, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Telefon Kafe');
    B = await signup(app, 'Başka Kafe');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    ali = await invite('Personel', [{ branchId: A.branchId }], 'Ali Personel');
    veli = await invite('Personel', [{ branchId: kadikoyId }], 'Veli Personel');
    mgr = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Kişi');
  });
  afterAll(() => app.close());

  // ---------------------------------------------------------------------------
  describe('profil fotoğrafı', () => {
    it('kişi hesap seçmeden yükler, görür ve kaldırır; tür ve boyut denetlenir', async () => {
      await api(ali, null).get('/me/avatar').expect(404);
      await api(ali, null).post('/me/avatar').expect(400);
      await api(ali, null).post('/me/avatar').attach('file', Buffer.from('<svg></svg>'), { filename: 'x.png', contentType: 'image/png' }).expect(400);
      const big = Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024 + 10, 2)]);
      const tooBig = await api(ali, null).post('/me/avatar').attach('file', big, 'b.png').expect(413);
      expect(tooBig.body.message).toBe('Profil fotoğrafı en fazla 2 MB olabilir.');

      const up = (await api(ali, null).post('/me/avatar').attach('file', PNG, 'ben.png').expect(200)).body;
      expect(up).toEqual({ hasAvatar: true, avatarUpdatedAt: expect.any(String) });
      const got = await api(ali, null).get('/me/avatar').expect(200);
      expect(got.headers['content-type']).toBe('image/png');
      expect(got.headers['x-content-type-options']).toBe('nosniff');
      expect(Buffer.compare(got.body, PNG)).toBe(0);
      expect((await api(ali, null).get('/me').expect(200)).body.user.avatarUpdatedAt).toBe(up.avatarUpdatedAt);

      // Yenisi eskisinin yerine geçer.
      await api(ali, null).post('/me/avatar').attach('file', JPEG, 'yeni.jpg').expect(200);
      expect((await api(ali, null).get('/me/avatar').expect(200)).headers['content-type']).toBe('image/jpeg');
    });

    it('yönetici kendi şubesindeki kişinin fotoğrafını görür; başka şubenin müdürü ve personel göremez', async () => {
      const got = await api(mgr).get(`/members/${ali.membershipId}/avatar`).expect(200);
      expect(got.headers['content-type']).toBe('image/jpeg');
      await api(A).get(`/members/${ali.membershipId}/avatar`).expect(200);
      // Kişinin kendisi seçili hesapta da görür.
      await api(ali).get(`/members/${ali.membershipId}/avatar`).expect(200);
      // Personel başkasının fotoğrafını göremez; fotoğrafı olmayan kişi 404.
      await api(veli).get(`/members/${ali.membershipId}/avatar`).expect(404);
      await api(mgr).get(`/members/${mgr.membershipId}/avatar`).expect(404);
      // Personel listesinde ve kartta yüklenme zamanı görünür.
      const people = (await api(mgr).get('/personnel/people').expect(200)).body.people;
      expect(people.find((p: any) => p.id === ali.membershipId).user.avatarUpdatedAt).toEqual(expect.any(String));
    });

    it('başka hesap fotoğrafa erişemez', async () => {
      await api(B, B).get(`/members/${ali.membershipId}/avatar`).expect(404);
      await api(B, B).get('/members/not-a-uuid/avatar').expect(400);
    });

    it('kaldırınca fotoğraf gider ve dışa aktarmada yer alır', async () => {
      const exp = (await api(ali, null).get('/me/export').expect(200)).body;
      expect(exp.user).toMatchObject({ avatarMime: 'image/jpeg', avatarUpdatedAt: expect.any(String) });
      expect(exp.user.avatarKey).toBeUndefined();
      expect((await api(ali, null).delete('/me/avatar').expect(200)).body).toEqual({ hasAvatar: false, avatarUpdatedAt: null });
      await api(ali, null).get('/me/avatar').expect(404);
      await api(mgr).get(`/members/${ali.membershipId}/avatar`).expect(404);
      expect((await api(ali, null).get('/me').expect(200)).body.user.avatarUpdatedAt).toBeNull();
    });
  });

  // ---------------------------------------------------------------------------
  describe('yönetici "Durum" özeti ve canlı durum', () => {
    const query = async (sql: string, values: unknown[]) => {
      const db = new Client({ connectionString: testEnv().ownerUrl });
      await db.connect();
      try {
        await db.query(sql, values);
      } finally {
        await db.end();
      }
    };
    const setZone = (zone: string) => query('UPDATE branches SET timezone = $2 WHERE account_id = $1', [A.accountId, zone]);
    // Sonraki bölümler İstanbul saatiyle ve kendi kayıtlarıyla kurulu: pazar gecesi 00:00-03:00 arasında
    // "bir saat önceki" vardiya geçen haftaya düşer ve haftalık özete karışırdı.
    afterAll(async () => {
      await setZone('Europe/Istanbul');
      for (const table of ['attendance_records', 'shifts']) await query(`DELETE FROM ${table} WHERE account_id = $1`, [A.accountId]);
    });

    beforeAll(async () => {
      await setZone(noonZone());
      const now = Date.now();
      // Ali şu an çalışıyor (vardiyası bir saat önce başladı, 20 dakika geç girdi).
      await api(A)
        .post('/shifts')
        .send({ branchId: A.branchId, membershipId: ali.membershipId, startsAt: new Date(now - HOUR).toISOString(), endsAt: new Date(now + 4 * HOUR).toISOString(), allowWarnings: true, allowUnavailable: true })
        .expect(201);
      await api(A).post('/attendance').send({ membershipId: ali.membershipId, branchId: A.branchId, clockInAt: new Date(now - 40 * 60_000).toISOString() }).expect(201);
      // Veli Kadıköy'de vardiyasında ama gelmedi.
      await api(A)
        .post('/shifts')
        .send({ branchId: kadikoyId, membershipId: veli.membershipId, startsAt: new Date(now - HOUR).toISOString(), endsAt: new Date(now + 3 * HOUR).toISOString(), allowWarnings: true, allowUnavailable: true })
        .expect(201);
      await api(ali).post('/leaves').send({ type: 'ANNUAL', startDate: addDays(new Date().toISOString().slice(0, 10), 30), endDate: addDays(new Date().toISOString().slice(0, 10), 30) }).expect(201);
    });

    it('müdür kendi şubesinin özetini alır: içeride, geç kalan, bekleyen onaylar', async () => {
      const home = (await api(mgr).get('/overview/mobile/home').expect(200)).body;
      expect(home.branches.map((b: any) => b.id)).toEqual([A.branchId]);
      expect(home.presence).toMatchObject({ inside: 1, onBreak: 0, late: 1, notArrived: 0 });
      expect(home.approvals.total).toBeGreaterThanOrEqual(1);
      expect(home.approvals.tabs.find((t: any) => t.key === 'leaves')).toMatchObject({ count: 1 });
      expect(home.sales).toMatchObject({ net: 0 });
      expect(home.tasks).toMatchObject({ total: 0 });
    });

    it('hesap sahibi şube seçer; başka hesabın şubesi bulunamaz', async () => {
      const all = (await api(A).get('/overview/mobile/home').expect(200)).body;
      expect(all.branches.map((b: any) => b.id).sort()).toEqual([A.branchId, kadikoyId].sort());
      expect(all.presence).toMatchObject({ inside: 1, notArrived: 1 });
      const kadikoy = (await api(A).get(`/overview/mobile/home?branchId=${kadikoyId}`).expect(200)).body;
      expect(kadikoy.presence).toMatchObject({ inside: 0, notArrived: 1 });
      await api(A).get(`/overview/mobile/home?branchId=${B.branchId}`).expect(404);
      await api(A).get('/overview/mobile/home?branchId=yok').expect(400);
    });

    it('bir izni hesap çapında, öteki şube düzeyinde olan kişi bütün şubeleri seçebilir', async () => {
      const pick = async (sales: string, shift: string) => {
        const permissions = [{ permission: 'SALES_VIEW', scope: sales }, { permission: 'SHIFT_VIEW', scope: shift }];
        await api(A).post('/roles').send({ name: `Seçici ${sales} ${shift}`, permissions }).expect(201);
        const who = await invite(`Seçici ${sales} ${shift}`, [{ branchId: A.branchId }], `Seçici ${sales} ${shift}`);
        return (await api(who).get('/overview/mobile/home').expect(200)).body.branches.map((b: any) => b.id).sort();
      };
      expect(await pick('ACCOUNT', 'BRANCH')).toEqual([A.branchId, kadikoyId].sort());
      expect(await pick('BRANCH', 'ACCOUNT')).toEqual([A.branchId, kadikoyId].sort());
      expect(await pick('BRANCH', 'BRANCH')).toEqual([A.branchId]);
    });

    it('canlı durum: önce gelmeyen, telefon yalnızca kişiyi görebilen yöneticiye', async () => {
      const st = (await api(A).get('/overview/mobile/status').expect(200)).body;
      expect(st.statusKnown).toBe(true);
      expect(st.rows.map((r: any) => [r.personName, r.state])).toEqual([
        ['Veli Personel', 'NOT_ARRIVED'],
        ['Ali Personel', 'WORKING'],
      ]);
      const aliRow = st.rows.find((r: any) => r.membershipId === ali.membershipId);
      expect(aliRow).toMatchObject({ lateMinutes: 20, branchName: 'Merkez', unplanned: false, firstClockIn: expect.any(String) });
      expect('phone' in aliRow).toBe(true);
      // Müdür yalnızca kendi şubesini görür.
      const m = (await api(mgr).get('/overview/mobile/status').expect(200)).body;
      expect(m.rows.map((r: any) => r.membershipId)).toEqual([ali.membershipId]);
      await api(mgr).get(`/overview/mobile/status?branchId=${kadikoyId}`).expect(200).expect((r) => expect(r.body.rows).toEqual([]));
    });

    it('personel yönetici özetinden bir şey göremez; başka hesap A’nın kişilerini görmez', async () => {
      const home = (await api(ali).get('/overview/mobile/home').expect(200)).body;
      expect(home).toMatchObject({ branches: [], sales: null, presence: null, tasks: null });
      expect(home.approvals.total).toBe(0);
      const st = (await api(ali).get('/overview/mobile/status').expect(200)).body;
      expect(st.rows).toEqual([]);
      expect(st.visible).toBe(false);
      const other = (await api(B, B).get('/overview/mobile/status').expect(200)).body;
      expect(other.rows).toEqual([]);
      expect(other.branches.map((b: any) => b.id)).toEqual([B.branchId]);
    });
  });

  // ---------------------------------------------------------------------------
  describe('haftalık özet', () => {
    let weekStart: string;

    it('varsayılan geçen hafta; hafta seçenekleri ve doğrulama', async () => {
      const s = (await api(ali).get('/me/weekly-summary').expect(200)).body;
      weekStart = s.weekStart;
      expect(new Date(`${weekStart}T00:00:00Z`).getUTCDay()).toBe(1);
      expect(s.weeks[1]).toBe(weekStart);
      expect(s.currentWeek).toBe(addDays(weekStart, 7));
      expect(s.weekEnd).toBe(addDays(weekStart, 6));
      expect(s.days).toHaveLength(7);
      await api(ali).get('/me/weekly-summary?week=2020-01-01').expect(400);
      await api(ali).get(`/me/weekly-summary?week=${addDays(weekStart, 30)}`).expect(400);
      await api(ali).get('/me/weekly-summary?week=dun').expect(400);
    });

    it('geçen haftanın saatleri, geç girişleri, devamsızlığı ve görevleri', async () => {
      // Pazartesi 09:00-17:00 vardiya, 09:20 giriş, 12:00-12:30 mola, 17:00 çıkış.
      await api(A)
        .post('/shifts')
        .send({ branchId: A.branchId, membershipId: ali.membershipId, startsAt: ist(weekStart, '09:00'), endsAt: ist(weekStart, '17:00'), allowWarnings: true, allowUnavailable: true })
        .expect(201);
      await api(A).post('/attendance').send({ membershipId: ali.membershipId, branchId: A.branchId, clockInAt: ist(weekStart, '09:20'), clockOutAt: ist(weekStart, '17:00') }).expect(201);
      // Salı vardiyası var, gelmedi.
      const tue = addDays(weekStart, 1);
      await api(A)
        .post('/shifts')
        .send({ branchId: A.branchId, membershipId: ali.membershipId, startsAt: ist(tue, '09:00'), endsAt: ist(tue, '13:00'), allowWarnings: true, allowUnavailable: true })
        .expect(201);
      // Bir görev o hafta tamamlandı.
      const task = (await api(A).post('/tasks').send({ branchId: A.branchId, title: 'Vitrin', assigneeId: ali.membershipId, dueAt: ist(tue, '18:00') }).expect(201)).body;
      await api(ali).post(`/tasks/${task.id}/complete`).send({ done: true }).expect(201);
      // Tamamlanma zamanı geçen haftaya alınır (uç her zaman "şimdi" yazar).
      const db = new Client({ connectionString: testEnv().ownerUrl });
      await db.connect();
      await db.query('UPDATE tasks SET completed_at = $1 WHERE id = $2', [ist(tue, '17:30'), task.id]);
      await db.end();

      const s = (await api(ali).get(`/me/weekly-summary?week=${addDays(weekStart, 3)}`).expect(200)).body;
      expect(s.weekStart).toBe(weekStart);
      expect(s.attendance).toMatchObject({ workedMinutes: 460, daysWorked: 1, lateCount: 1, lateMinutes: 20, absentCount: 1, onTimeCount: 0 });
      expect(s.shifts).toEqual({ count: 2, plannedMinutes: 720 });
      expect(s.tasks).toMatchObject({ assigned: 1, completed: 1, completedByMe: 1 });
      expect(s.days[0]).toMatchObject({ date: weekStart, plannedMinutes: 480, workedMinutes: 460, late: true, absent: false });
      expect(s.days[1]).toMatchObject({ date: tue, absent: true });
      // Prim modülü yeni hesapta kapalı: bölüm boş gelir.
      expect(s.bonus).toBeNull();
      expect(s.hasActivity).toBe(true);
    });

    it('pazartesi 09:00’dan sonra bir kez bildirim gider; etkinliği olmayana gitmez', async () => {
      const service = app.get(WeeklySummaryService);
      const monday = addDays(weekStart, 7);
      expect(await service.runAccount(A.accountId, new Date(ist(monday, '08:30')))).toBe(0);
      expect(await service.runAccount(A.accountId, new Date(ist(addDays(monday, 2), '10:00')))).toBe(0);
      expect(await service.runAccount(A.accountId, new Date(ist(monday, '10:00')))).toBe(1);
      expect(await service.runAccount(A.accountId, new Date(ist(monday, '11:00')))).toBe(0);
      const list = (await api(ali).get('/notifications').expect(200)).body.items;
      const n = list.find((x: any) => x.kind === 'WEEKLY_SUMMARY_READY');
      expect(n).toMatchObject({ title: 'Haftalık özetiniz hazır', link: `/m/haftalik-ozet?hafta=${weekStart}` });
      expect(n.body).toBe('Geçen hafta 7 sa 40 dk çalıştınız, 1 geç giriş, 1 görev tamamladınız.');
      expect((await api(mgr).get('/notifications').expect(200)).body.items.some((x: any) => x.kind === 'WEEKLY_SUMMARY_READY')).toBe(false);
      // Bildirim tercihlerinde ayrı kategori.
      const prefs = (await api(ali).get('/notifications/preferences').expect(200)).body;
      expect(prefs.categories.map((c: any) => c.code)).toContain('WEEKLY_SUMMARY');
    });

    it('gönderim kayıtları hesabın dökümünde; başka hesap göremez', async () => {
      const own = (await api(A).get('/account/export').expect(200)).body;
      expect(own.weeklySummarySends.length).toBeGreaterThanOrEqual(1);
      expect(own.weeklySummarySends.find((r: any) => r.membershipId === ali.membershipId)).toMatchObject({ notified: true, workedMinutes: 460 });
      const other = (await api(B, B).get('/account/export').expect(200)).body;
      expect(other.weeklySummarySends).toEqual([]);
      // B'nin zamanlayıcısı A'nın kişilerine dokunmaz.
      const service = app.get(WeeklySummaryService);
      await service.runAccount(B.accountId, new Date(ist(addDays(weekStart, 7), '10:00')));
      const again = (await api(A).get('/account/export').expect(200)).body;
      expect(again.weeklySummarySends.every((r: any) => r.accountId === A.accountId)).toBe(true);
    });
  });
});
