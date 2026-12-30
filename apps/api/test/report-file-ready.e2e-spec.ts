/**
 * Arka planda hazırlanan rapor dosyası: personel ve şube ağı raporları da
 * hazırlanır, dosya bitince isteyen kişiye tek bildirim gider, indirirken
 * kişinin bugünkü erişimi yeniden denetlenir. Sunucu yeniden başlasa ya da iki
 * sunucu aynı dosyayı alsa da sonuç ve bildirim tektir.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { Client } from 'pg';
import request from 'supertest';

import { AccessService } from '../src/access/access.service';
import { PrismaService } from '../src/db/prisma.service';
import { MemoryMailSender } from '../src/mail/mail';
import { EmailChannel, MemoryChannel } from '../src/notifications/channels';
import { NotificationsService } from '../src/notifications/notifications.service';
import { ReportDeliveryScheduler } from '../src/report-delivery/report-delivery.scheduler';
import { ReportFileStorage } from '../src/report-delivery/report-file-storage';
import { ReportFilesService } from '../src/report-delivery/report-files.service';
import { SalesDepthService } from '../src/sales/sales-depth.service';
import { SalesReportsService } from '../src/sales/sales-reports.service';
import { as, createTestApp, setBusinessModel, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const DAY = 86_400_000;
const MIN = 60_000;
const dayOf = (n: number) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);
const ist = (day: string, time: string) => `${day}T${time}:00+03:00`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const FIVE = ['staff-hours', 'unusual-treats', 'staff-demographics', 'branch-sell-counts', 'royalty'];
const CHANGED = { statusCode: 403, code: 'REPORT_ACCESS_CHANGED', message: 'Bu dosya artık erişiminiz olmayan bilgiler içeriyor. Raporu yeniden hazırlayın.' };

interface Person {
  token: string;
  email: string;
  userId: string;
  membershipId: string;
}

describe('rapor dosyası: beş rapor, bildirim ve indirirken erişim', () => {
  let app: INestApplication;
  let db: Client;
  const mail = new MemoryMailSender();
  const memory = new MemoryChannel();
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let both: Person;
  let kad: Person;
  const D = dayOf(-3);
  const D1 = dayOf(-2);
  const range = { from: D, to: D1 };

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const files = () => app.get(ReportFilesService);
  const prisma = () => app.get(PrismaService);
  const depth = () => app.get(SalesDepthService);
  /** Aynı veritabanına bağlı ikinci sunucu: kendi sırası olan ayrı bir hizmet. */
  const otherServer = () => new ReportFilesService(prisma(), app.get(AccessService), depth(), app.get(ReportFileStorage), app.get(NotificationsService));

  const post = (who: { token: string }, slug: string, params: Record<string, string> = range, format = 'csv', account = A) =>
    api(who, account).post('/report-files').send({ slug, format, params });

  async function waitFile(id: string, who: { token: string } = A, account = A) {
    for (let i = 0; i < 200; i += 1) {
      const r = await api(who, account).get(`/report-files/${id}`).expect(200);
      if (r.body.status === 'READY' || r.body.status === 'FAILED') return r.body;
      await sleep(50);
    }
    throw new Error('Dosya hazırlanmadı.');
  }
  async function make(who: { token: string }, slug: string, params: Record<string, string> = range, format = 'csv', account = A) {
    const id = (await post(who, slug, params, format, account).expect(201)).body.id as string;
    return waitFile(id, who, account);
  }
  /** Kendiliğinden başlamadan kuyrukta bekleyen dosya. */
  async function queued(who: { token: string }, slug = 'ledger', params: Record<string, string> = range) {
    files().autoStart = false;
    try {
      return (await post(who, slug, params).expect(201)).body.id as string;
    } finally {
      files().autoStart = true;
    }
  }
  const row = async (id: string) => (await db.query('SELECT * FROM report_files WHERE id = $1', [id])).rows[0];
  const notes = async (id: string) => (await db.query(`SELECT * FROM notifications WHERE entity_type = 'REPORT_FILE' AND entity_id = $1 ORDER BY created_at`, [id])).rows;
  const text = async (id: string, who: { token: string } = A, account = A) => (await api(who, account).get(`/report-files/${id}/download`).expect(200)).text;
  const onDisk = (id: string, account = A) => existsSync(app.get(ReportFileStorage).pathOf(account.accountId, id));

  async function invite(units: object[], name: string, roleName = 'Şube Müdürü'): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const roleId = roles.body.find((r: { name: string }) => r.name === roleName).id;
    const email = uniqueEmail('dosya');
    const inv = await api(A).post('/invitations').send({ email, roleId, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    const m = await db.query('SELECT user_id FROM memberships WHERE id = $1', [acc.body.membershipId]);
    return { token: acc.body.accessToken, email, membershipId: acc.body.membershipId, userId: m.rows[0].user_id };
  }
  const revoke = (p: Person, permission: string) =>
    db.query(
      `INSERT INTO member_permission_overrides (id, account_id, membership_id, permission, effect, updated_at) VALUES ($1, $2, $3, $4, 'REVOKE', now())`,
      [randomUUID(), A.accountId, p.membershipId, permission],
    );
  const restore = (p: Person) => db.query('DELETE FROM member_permission_overrides WHERE membership_id = $1', [p.membershipId]);
  async function keyFor(account: SignedUp, branchId: string) {
    const src = await api(account, account).post('/sales-sources').send({ businessId: account.businessId, name: `Kasa ${randomUUID().slice(0, 6)}`, kind: 'API' }).expect(201);
    return (await api(account, account).post(`/sales-sources/${src.body.id}/keys`).send({ branchId, name: 'Kasa' }).expect(201)).body.key as string;
  }
  const memberOf = async (account: SignedUp) => (await db.query('SELECT id FROM memberships WHERE account_id = $1', [account.accountId])).rows[0].id as string;
  /** Bir dakikalık çok sayıda kapanmış giriş-çıkış kaydı. */
  const manyRecords = (account: SignedUp, membershipId: string, day: string, n: number) =>
    db.query(
      `INSERT INTO attendance_records (id, account_id, branch_id, membership_id, clock_in_at, clock_out_at, created_at, updated_at)
       SELECT gen_random_uuid(), $1, $2, $3, $4::timestamptz + g * interval '1 second', $4::timestamptz + g * interval '1 second' + interval '1 minute', now(), now() FROM generate_series(1, $5::int) g`,
      [account.accountId, account.branchId, membershipId, ist(day, '01:00'), n],
    );
  async function until(done: () => boolean) {
    for (let i = 0; i < 1500; i += 1) {
      if (done()) return;
      await sleep(20);
    }
    throw new Error('Beklenen durum oluşmadı.');
  }
  const push = (key: string, sales: object[]) => request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key}`).send({ sales }).expect(200);

  beforeAll(async () => {
    app = await createTestApp({ mail, notificationChannels: [new EmailChannel(mail), memory] });
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Dosya Kafe');
    B = await signup(app, 'Tek Kafe');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    both = await invite([{ branchId: A.branchId }, { branchId: kadikoyId }], 'Müdür İki Şube');
    kad = await invite([{ branchId: kadikoyId }], 'Müdür Kadıköy');
    await push(await keyFor(A, A.branchId), [
      {
        externalId: 'F1', receiptNo: '1', soldAt: ist(D, '12:00'), total: 400, staff: { id: 'G1', name: 'Ali Garson' },
        items: [{ name: 'Latte', quantity: 4, unitPrice: 100, category: 'Kahve' }, { name: 'Pasta', quantity: 3, unitPrice: 100, category: 'Tatlı', treat: true }],
        payments: [{ method: 'Nakit', amount: 400 }],
      },
      { externalId: 'F2', receiptNo: '2', soldAt: ist(D, '13:00'), total: 200, staff: { id: 'G2', name: 'Veli Garson' }, items: [{ name: 'Latte', quantity: 2, unitPrice: 100, category: 'Kahve' }], payments: [{ method: 'Nakit', amount: 200 }] },
      { externalId: 'F3', receiptNo: '3', soldAt: ist(D1, '13:00'), total: 300, staff: { id: 'G2', name: 'Veli Garson' }, items: [{ name: 'Latte', quantity: 3, unitPrice: 100, category: 'Kahve' }], payments: [{ method: 'Nakit', amount: 300 }] },
    ]);
    await push(await keyFor(A, kadikoyId), [{ externalId: 'K1', receiptNo: '9', soldAt: ist(D, '10:00'), total: 500, staff: { id: 'K9', name: 'Kadıköy Garson' }, items: [{ name: 'Latte', quantity: 5, unitPrice: 100, category: 'Kahve' }], payments: [{ method: 'Nakit', amount: 500 }] }]);
    for (const [branch, m] of [[A.branchId, both.membershipId], [kadikoyId, kad.membershipId]]) {
      await db.query(
        `INSERT INTO attendance_records (id, account_id, branch_id, membership_id, clock_in_at, clock_out_at, created_at, updated_at)
         VALUES (gen_random_uuid(), $1, $2, $3, $4::timestamptz, $5::timestamptz, now(), now())`,
        [A.accountId, branch, m, ist(D, '10:00'), ist(D, '14:00')],
      );
    }
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    prisma().closing = false;
    files().autoStart = true;
    await restore(both);
    await restore(kad);
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  describe('beş rapor', () => {
    it.each(FIVE)('%s: Excel ve CSV hazır olur ve iner; CSV anında dışa aktarmayla aynıdır', async (slug) => {
      const xlsx = await make(A, slug, range, 'xlsx');
      expect(xlsx).toMatchObject({ slug, status: 'READY', error: null, kind: 'sales-depth' });
      expect(xlsx.fileName).toMatch(/\.xlsx$/);
      expect(Object.keys(xlsx).sort()).toEqual(['createdAt', 'createdById', 'createdByName', 'error', 'expiresAt', 'fileName', 'finishedAt', 'format', 'id', 'kind', 'params', 'rowCount', 'sizeBytes', 'slug', 'status', 'title']);
      const csv = await make(A, slug);
      expect(csv.status).toBe('READY');
      const now = await api(A).get(`/sales-reports/${slug}/export`).query({ ...range, format: 'csv' }).expect(200);
      expect(await text(csv.id)).toBe(now.text);
      expect(csv.sizeBytes).toBe(Buffer.byteLength(now.text, 'utf8'));
    });

    it('süzgeçler sayıya çevrilir, dosyaya uygulanır; geçersizi reddedilir', async () => {
      expect((await make(A, 'unusual-treats', { ...range, factor: '10' })).rowCount).toBe(0);
      expect((await make(A, 'unusual-treats', { ...range, factor: '2', minTreat: '50' })).rowCount).toBe(1);
      await post(A, 'unusual-treats', { ...range, factor: '0.5' }).expect(400);
      const staff = await text((await make(A, 'staff-hours')).id);
      const branch = await text((await make(A, 'staff-hours', { ...range, groupBy: 'branch' })).id);
      expect(staff).toContain('Müdür İki Şube');
      expect(branch).not.toContain('Müdür İki Şube');
      const qty = await text((await make(A, 'branch-sell-counts')).id);
      const money = await text((await make(A, 'branch-sell-counts', { ...range, measure: 'revenue' })).id);
      expect(money).toContain('(TL)');
      expect(qty).not.toContain('(TL)');
    });

    it('personel-saat: kapanmış mola düşülür, açık kalmış mola yok sayılır; dosya ve ekran aynı saati yazar', async () => {
      const C = await signup(app, 'Mola Kafe');
      const m = await memberOf(C);
      const record = async (day: string, from: string, to: string, breaks: [string, string | null][] = []) => {
        const r = await db.query(
          `INSERT INTO attendance_records (id, account_id, branch_id, membership_id, clock_in_at, clock_out_at, created_at, updated_at)
           VALUES (gen_random_uuid(), $1, $2, $3, $4::timestamptz, $5::timestamptz, now(), now()) RETURNING id`,
          [C.accountId, C.branchId, m, ist(day, from), ist(day, to)],
        );
        for (const [start, end] of breaks) {
          await db.query(
            `INSERT INTO attendance_breaks (id, account_id, attendance_record_id, membership_id, started_at, ended_at, limit_minutes, created_at, updated_at)
             VALUES (gen_random_uuid(), $1, $2, $3, $4::timestamptz, $5::timestamptz, 30, now(), now())`,
            [C.accountId, r.rows[0].id, m, ist(day, start), end && ist(day, end)],
          );
        }
      };
      await record(D, '09:00', '13:00', [['10:00', '10:30'], ['12:00', null]]); // 4 saat - 30 dk = 3,5
      await record(D, '14:00', '16:00'); // 2
      await record(D1, '12:00', '18:00', [['13:00', '13:45']]); // 6 saat - 45 dk = 5,25
      const screen = (await api(C, C).get('/sales-reports/staff-hours').query(range).expect(200)).body;
      expect(screen.rows).toEqual([expect.objectContaining({ staff: 'Hesap Sahibi', hours: 10.75 })]);
      expect(screen.totals.hours).toBe(10.75);
      const lines = (await text((await make(C, 'staff-hours', range, 'csv', C)).id, C, C)).replace(/^\uFEFF/, '').trim().split('\r\n').map((l) => l.split(';'));
      const at = lines[0].indexOf('Çalışılan saat');
      expect(lines.slice(1).map((l) => [l[0], Number(l[at].replace(',', '.'))])).toEqual([['Hesap Sahibi', 10.75], ['Toplam', 10.75]]);
    });

    it('tek işletmeli hesap: şube ağı raporları listede yok ve reddedilir; personel-saat çalışır', async () => {
      const cat = (await api(B, B).get('/report-files/catalog').expect(200)).body as { slug: string }[];
      const slugs = cat.map((c) => c.slug);
      expect(slugs).toEqual(expect.arrayContaining(['staff-hours', 'unusual-treats', 'staff-demographics', 'ledger']));
      expect(slugs).not.toContain('royalty');
      expect(slugs).not.toContain('branch-sell-counts');
      for (const slug of ['royalty', 'branch-sell-counts']) {
        const r = await post(B, slug, range, 'csv', B).expect(403);
        expect(r.body.message).toBe('Bu rapor yalnız şubeli işletmelerde kullanılır.');
      }
      expect((await make(B, 'staff-hours', range, 'csv', B)).status).toBe('READY');
    });

    it('beklerken tek işletmeye dönen hesapta dosya nedeniyle birlikte başarısız olur', async () => {
      const id = await queued(A, 'royalty');
      await setBusinessModel(A.accountId, 'SINGLE');
      try {
        expect(await files().process(A.accountId, id)).toBe(false);
      } finally {
        await setBusinessModel(A.accountId, 'MULTI_BRANCH');
      }
      expect(await row(id)).toMatchObject({ status: 'FAILED', error: 'Bu rapor yalnız şubeli işletmelerde kullanılır.', access_scope: null });
    });

    it('ek izin: izin yoksa rapor listede yok ve istek reddedilir; bilinmeyen rapor önce 404', async () => {
      const all = (await api(both).get('/report-files/catalog').expect(200)).body;
      expect(all.map((c: { slug: string }) => c.slug)).toEqual(expect.arrayContaining(FIVE));
      expect(Object.keys(all[0]).sort()).toEqual(['exportFormats', 'group', 'slug', 'title']);
      for (const hidden of ['ledger-day', 'tables-none']) expect(all.some((c: { slug: string }) => c.slug === hidden)).toBe(false);
      for (const [permission, slug, message] of [
        ['REPORT_VIEW', 'staff-hours', 'Çalışma saatlerini görme yetkiniz yok.'],
        ['PERSONNEL_VIEW', 'staff-demographics', 'Personel bilgilerini görme yetkiniz yok.'],
      ]) {
        await revoke(both, permission);
        const cat = (await api(both).get('/report-files/catalog').expect(200)).body as { slug: string }[];
        expect(cat.some((c) => c.slug === slug)).toBe(false);
        expect(cat.some((c) => c.slug === 'royalty')).toBe(true);
        // Yetki, süzgeçten önce denetlenir.
        expect((await post(both, slug, { hacker: '1' }).expect(403)).body.message).toBe(message);
        await restore(both);
      }
      await post(both, 'yok-boyle').expect(404);
    });

    it('şube müdürünün dosyası başka şubeyi anmaz ve kapsamı yalnız kendi şubesidir', async () => {
      for (const slug of ['staff-hours', 'branch-sell-counts', 'royalty']) {
        const f = await make(kad, slug, slug === 'staff-hours' ? { ...range, groupBy: 'branch' } : range);
        const body = await text(f.id, kad);
        expect(body).toContain('Kadıköy');
        expect(body).not.toContain('Merkez');
        expect((await row(f.id)).access_scope).toEqual({ branchIds: [kadikoyId], permission: slug === 'staff-hours' ? 'REPORT_VIEW' : null, cost: false });
      }
    });
  });

  describe('sınırlar', () => {
    it('çok uzun aralık dosyayı nedeniyle birlikte başarısız yapar', async () => {
      const f = await make(A, 'staff-hours', { from: dayOf(-100), to: D1 });
      expect(f).toMatchObject({ status: 'FAILED', error: 'Bu raporun aralığı en fazla 93 gün olabilir.' });
    });

    it('2000 üründen fazlası dosyaya eksiksiz yazılır; satırların toplamı toplam satırını tutar', async () => {
      const C = await signup(app, 'Çok Ürün Kafe');
      await setBusinessModel(C.accountId, 'MULTI_BRANCH');
      await push(await keyFor(C, C.branchId), [{ externalId: 'C1', receiptNo: '1', soldAt: ist(D, '12:00'), total: 1, items: [{ name: 'Tohum', quantity: 1, unitPrice: 1, category: 'Kahve' }], payments: [{ method: 'Nakit', amount: 1 }] }]);
      await db.query(
        `INSERT INTO sale_items (id, account_id, sale_id, name, category, quantity, unit_price, total)
         SELECT gen_random_uuid(), s.account_id, s.id, 'Ürün ' || g, 'Kahve', 1, 100, 100 FROM sales s, generate_series(1, 2100) g WHERE s.account_id = $1`,
        [C.accountId],
      );
      const f = await make(C, 'branch-sell-counts', range, 'csv', C);
      expect(f).toMatchObject({ status: 'READY', rowCount: 2101 });
      const lines = (await text(f.id, C, C)).replace(/^\uFEFF/, '').trim().split(/\r?\n/);
      expect(lines).toHaveLength(2103);
      const last = (l: string) => Number(l.split(/[;,]/).pop()!.replace(/"/g, ''));
      expect(lines.slice(1, -1).reduce((a, l) => a + last(l), 0)).toBe(last(lines[lines.length - 1]));
      // Ekrandaki rapor eskisi gibi 2000 satırda durur ve bunu söyler.
      const screen = (await api(C, C).get('/sales-reports/branch-sell-counts').query(range).expect(200)).body;
      expect(screen.rows).toHaveLength(2000);
      expect(screen.notes.join(' ')).toContain('İlk 2000 ürün');
    });

    it('50.000 üstü giriş-çıkış kaydı eksik sayılmaz, reddedilir', async () => {
      const C = await signup(app, 'Çok Kayıt Kafe');
      const m = await memberOf(C);
      await manyRecords(C, m, D, 50_000);
      expect((await make(C, 'staff-hours', range, 'csv', C)).status).toBe('READY');
      await manyRecords(C, m, D, 1);
      const message = 'Bu aralıkta çok fazla giriş-çıkış kaydı var. Tarih aralığını daraltın.';
      expect(await make(C, 'staff-hours', range, 'csv', C)).toMatchObject({ status: 'FAILED', error: message });
      expect((await api(C, C).get('/sales-reports/staff-hours').query(range).expect(400)).body.message).toBe(message);
      await db.query('DELETE FROM attendance_records WHERE account_id = $1', [C.accountId]);
    });

    it('özet e-postası, atlanan personel-saat uyarısının gerçek nedenini yazar: kayıt sınırı ya da izin', async () => {
      const LIMIT = 'Bu aralıkta çok fazla giriş-çıkış kaydı var. Tarih aralığını daraltın.';
      const PERMISSION = 'Personel-saat uyarısı için çalışma saatlerini görme izni gerekir.';
      const threshold = (account: SignedUp, staffHourMin: number | null) => api(account, account).put('/sales-report-settings').send({ paymentFees: [], staffHourMin }).expect(200);
      const preview = async (who: { token: string }, account: SignedUp, membershipId: string, branchId: string) =>
        (await api(who, account).post('/report-subscriptions/preview').send({ name: 'Uyarılı', sections: ['alerts'], frequency: 'DAILY', sendHour: 8, branchId, memberIds: [membershipId], emails: [], attachXlsx: false }).expect(200)).body;

      const C = await signup(app, 'Çok Kayıtlı Özet Kafe');
      const m = await memberOf(C);
      await threshold(C, 20_000);
      const clean = await preview(C, C, m, C.branchId);
      expect(clean.text).toContain('Uyarı yok.');
      expect(clean.text).not.toContain(LIMIT);
      await manyRecords(C, m, clean.period.from, 50_001);
      const over = await preview(C, C, m, C.branchId);
      expect(over.text).toContain(`Uyarı yok. (${LIMIT})`);
      expect(over.text).not.toContain(PERMISSION);
      await db.query('DELETE FROM attendance_records WHERE account_id = $1', [C.accountId]);

      await threshold(A, 20_000);
      try {
        await revoke(kad, 'REPORT_VIEW');
        expect((await preview(kad, A, kad.membershipId, kadikoyId)).text).toContain(`Uyarı yok. (${PERMISSION})`);
      } finally {
        await threshold(A, null);
      }
    });

    it('hazırlama süresi 60 saniyedir: takılmış sayma süresinden (5 dakika) kısa kalır', async () => {
      const id = await queued(A);
      const spy = jest.spyOn(depth(), 'export');
      expect(await files().process(A.accountId, id)).toBe(true);
      expect(spy.mock.calls.map((c) => c[5])).toEqual([{ timeoutMs: 60_000 }]);
    });

    it('5 saniyeyi aşan rapor arka planda hazırlanır; anında dışa aktarma sınırı değişmez', async () => {
      const reports = app.get(SalesReportsService);
      const scope = reports.scope.bind(reports);
      jest.spyOn(reports, 'scope').mockImplementation(async (tx, ...rest) => {
        await tx.$queryRaw`SELECT pg_sleep(6)::text`;
        return scope(tx, ...rest);
      });
      const id = (await post(A, 'ledger').expect(201)).body.id;
      await api(A).get('/sales-reports/ledger/export').query(range).expect(503);
      expect((await waitFile(id)).status).toBe('READY');
    });

    it('süre sınırı veritabanı sorgusunu da keser: takılan rapor sırayı tutmaz', async () => {
      const reports = app.get(SalesReportsService);
      jest.spyOn(reports, 'scope').mockImplementation(async (tx) => {
        await tx.$queryRaw`SELECT pg_sleep(20)::text`;
        throw new Error('buraya gelinmemeli');
      });
      const loaded = await app.get(AccessService).load(A.userId, A.accountId);
      if (!loaded.ok) throw new Error('Yetki yüklenemedi.');
      const at = Date.now();
      await expect(depth().export(loaded.access, 'ledger', {} as never, 'csv', 'tr', { timeoutMs: 1000 })).rejects.toThrow();
      expect(Date.now() - at).toBeLessThan(6000);
    });
  });

  it('para birimi kuralı ekrandakiyle aynıdır: karışık dönem nedeniyle birlikte başarısız olur, adet raporu hazırlanır, tek birim başlığa yazılır', async () => {
    const C = await signup(app, 'Birim Kafe');
    await setBusinessModel(C.accountId, 'MULTI_BRANCH');
    const sale = (id: string, day: string) => ({ externalId: id, receiptNo: id, soldAt: ist(day, '12:00'), total: 100, staff: { id: 'G1', name: 'Ali' }, items: [{ name: 'Latte', quantity: 1, unitPrice: 100, category: 'Kahve' }], payments: [{ method: 'Nakit', amount: 100 }] });
    await push(await keyFor(C, C.branchId), [sale('E1', D), sale('E2', D1)]);
    await db.query(`UPDATE sales SET currency = 'EUR' WHERE account_id = $1 AND external_id = 'E2'`, [C.accountId]);
    for (const slug of ['unusual-treats', 'royalty', 'staff-hours']) {
      const seen = await api(C, C).get(`/sales-reports/${slug}`).query(range).expect(409);
      const f = await make(C, slug, range, 'csv', C);
      expect(f).toMatchObject({ status: 'FAILED', error: seen.body.message });
      expect(await notes(f.id)).toMatchObject([{ kind: 'REPORT_FILE_FAILED', body: seen.body.message }]);
    }
    expect((await make(C, 'branch-sell-counts', range, 'csv', C)).status).toBe('READY');
    const euro = { from: D1, to: D1 };
    const f = await make(C, 'royalty', euro, 'csv', C);
    const file = await text(f.id, C, C);
    expect(file).toContain('(EUR)');
    expect(file).toBe((await api(C, C).get('/sales-reports/royalty/export').query({ ...euro, format: 'csv' }).expect(200)).text);
  });

  describe('indirirken erişim', () => {
    const denied = async (id: string, who: Person = both) => expect((await api(who).get(`/report-files/${id}/download`).expect(403)).body).toEqual(CHANGED);

    it('dosyadaki bir şubeye erişim kalkınca iner olmaz; hesap sahibi indirebilir; erişim dönünce iner', async () => {
      const f = await make(both, 'ledger');
      await text(f.id, both);
      await db.query('DELETE FROM membership_units WHERE membership_id = $1 AND branch_id = $2', [both.membershipId, A.branchId]);
      try {
        await denied(f.id);
        await text(f.id, A);
        // Kayıt görünür kalır, yalnız içeriği verilmez.
        expect((await api(both).get(`/report-files/${f.id}`).expect(200)).body.status).toBe('READY');
      } finally {
        await db.query('INSERT INTO membership_units (id, account_id, membership_id, branch_id) VALUES (gen_random_uuid(), $1, $2, $3)', [A.accountId, both.membershipId, A.branchId]);
      }
      await text(f.id, both);
    });

    it('reddedilen indirme işlem kaydına indirildi diye yazılmaz, bildirimi okundu yapmaz', async () => {
      const f = await make(both, 'staff-hours');
      await revoke(both, 'REPORT_VIEW');
      await denied(f.id);
      expect((await db.query(`SELECT 1 FROM audit_logs WHERE action = 'report.file_downloaded' AND entity_id = $1`, [f.id])).rowCount).toBe(0);
      expect((await notes(f.id))[0].read_at).toBeNull();
    });

    it('raporun ek izni kalkınca yalnız o raporun dosyası engellenir', async () => {
      const hours = await make(both, 'staff-hours');
      const people = await make(both, 'staff-demographics', {});
      const plain = await make(both, 'ledger');
      await revoke(both, 'REPORT_VIEW');
      await denied(hours.id);
      await text(people.id, both);
      await text(plain.id, both);
      await revoke(both, 'PERSONNEL_VIEW');
      await denied(people.id);
      for (const f of [hours, people]) await text(f.id, A);
    });

    it('ek izin satış şubelerinin yalnız bir bölümünü kapsıyorsa dosyanın kapsamı o bölümdür ve kişi kendi dosyasını indirir', async () => {
      await db.query(`INSERT INTO member_permission_overrides (id, account_id, membership_id, permission, effect, scope, updated_at) VALUES ($1, $2, $3, 'SALES_VIEW', 'GRANT', 'ACCOUNT', now())`, [randomUUID(), A.accountId, kad.membershipId]);
      const hours = await make(kad, 'staff-hours', { ...range, groupBy: 'branch' });
      expect(hours.status).toBe('READY');
      expect((await row(hours.id)).access_scope).toEqual({ branchIds: [kadikoyId], permission: 'REPORT_VIEW', cost: false });
      const body = await text(hours.id, kad);
      expect(body).toContain('Kadıköy');
      expect(body).not.toContain('Merkez');
      // Ek izin istemeyen raporun dosyası satış yetkisinin bütün şubelerini kapsar.
      const plain = await make(kad, 'ledger');
      expect((await row(plain.id)).access_scope).toEqual({ branchIds: expect.arrayContaining([A.branchId, kadikoyId]), permission: null, cost: false });
      // Satış yetkisi yeniden tek şubeye inince yalnız o şubeyi kapsayan dosya iner.
      await restore(kad);
      expect(await text(hours.id, kad)).toBe(body);
      await denied(plain.id, kad);
    });

    it.each([['treats', range], ['sell-counts', { ...range, cost: 'yes' }]] as const)('maliyet sütunu taşıyan %s dosyası, maliyeti görme yetkisi kalkınca inmez; maliyetsiz hazırlanan iner', async (slug, params) => {
      const noCost = async () => {
        await revoke(both, 'STOCK_VIEW');
        await revoke(both, 'STOCK_MANAGE');
      };
      await api(A).put('/modules/STOCK').send({ enabled: true }).expect(200);
      const withCost = await make(both, slug, params);
      expect((await row(withCost.id)).access_scope.cost).toBe(true);
      expect(await text(withCost.id, both)).toMatch(/maliyet/i);
      await noCost();
      await denied(withCost.id);
      await text(withCost.id, A);
      // Yetkisizken hazırlanan dosyada maliyet sütunu yoktur; kişi onu indirir.
      const without = await make(both, slug, params);
      expect((await row(without.id)).access_scope.cost).toBe(false);
      expect(await text(without.id, both)).not.toMatch(/Reçete maliyeti \(|Toplam maliyet/);
      // Kapsamı bilinmeyen eski dosyanın maliyet taşıyabileceği varsayılır.
      await db.query('UPDATE report_files SET access_scope = NULL WHERE id = $1', [withCost.id]);
      await db.query(`INSERT INTO member_permission_overrides (id, account_id, membership_id, permission, effect, scope, updated_at) VALUES ($1, $2, $3, 'SALES_VIEW', 'GRANT', 'ACCOUNT', now())`, [randomUUID(), A.accountId, both.membershipId]);
      await denied(withCost.id);
      // Yetki geri gelince yeni dosya iner.
      await restore(both);
      const again = await make(both, slug, params);
      await text(again.id, both);
    });

    it('maliyet yetkisi maliyet taşımayan raporların dosyasını etkilemez', async () => {
      await api(A).put('/modules/STOCK').send({ enabled: true }).expect(200);
      const plain = await make(both, 'ledger');
      const counts = await make(both, 'sell-counts');
      await revoke(both, 'STOCK_VIEW');
      await revoke(both, 'STOCK_MANAGE');
      await text(plain.id, both);
      await text(counts.id, both);
    });

    it('kapsamı bilinmeyen eski dosya: şube müdürüne kapalı, sahibe ve hesap genelinde satış görene açık', async () => {
      const f = await make(both, 'ledger');
      await db.query('UPDATE report_files SET access_scope = NULL WHERE id = $1', [f.id]);
      await denied(f.id);
      await text(f.id, A);
      await db.query(`INSERT INTO member_permission_overrides (id, account_id, membership_id, permission, effect, scope, updated_at) VALUES ($1, $2, $3, 'SALES_VIEW', 'GRANT', 'ACCOUNT', now())`, [randomUUID(), A.accountId, both.membershipId]);
      await text(f.id, both);
    });

    it.each([['staff-hours', 'REPORT_VIEW', range], ['staff-demographics', 'PERSONNEL_VIEW', {}]] as const)('kapsamı bilinmeyen eski %s dosyası: ek izin de bütün hesapta aranır; izin geri gelince iner', async (slug, extra, params) => {
      const everywhere = (permission: string) =>
        db.query(`INSERT INTO member_permission_overrides (id, account_id, membership_id, permission, effect, scope, updated_at) VALUES ($1, $2, $3, $4, 'GRANT', 'ACCOUNT', now())`, [randomUUID(), A.accountId, both.membershipId, permission]);
      const f = await make(both, slug, params);
      await db.query('UPDATE report_files SET access_scope = NULL WHERE id = $1', [f.id]);
      // Hesap genelinde satış yetmez: ek izin yalnız iki şubede.
      await everywhere('SALES_VIEW');
      await denied(f.id);
      await text(f.id, A);
      await everywhere(extra);
      await text(f.id, both);
      await restore(both);
      await everywhere('SALES_VIEW');
      await revoke(both, extra);
      await denied(f.id);
      await restore(both);
      await everywhere('SALES_VIEW');
      await everywhere(extra);
      await text(f.id, both);
    });

    it.each([['staff-hours', 'REPORT_VIEW', range], ['staff-demographics', 'PERSONNEL_VIEW', {}]] as const)('kapsamı kayıtlı %s dosyasında ek izin yazılmamışsa bugünkü raporun izni aranır; izin geri gelince iner', async (slug, extra, params) => {
      const f = await make(both, slug, params);
      await db.query(`UPDATE report_files SET access_scope = jsonb_set(access_scope, '{permission}', 'null') WHERE id = $1`, [f.id]);
      await text(f.id, both);
      await revoke(both, extra);
      await denied(f.id);
      await restore(both);
      await text(f.id, both);
    });

    it('kayıtlı şube silinmişse dosya sahibi dışında kimseye açılmaz', async () => {
      const f = await make(both, 'ledger');
      await db.query('UPDATE report_files SET access_scope = $2 WHERE id = $1', [f.id, JSON.stringify({ branchIds: [A.branchId, randomUUID()], permission: null, cost: false })]);
      await denied(f.id);
      await text(f.id, A);
    });
  });

  describe('bildirim', () => {
    it('hazır dosya: yalnız isteyen kişiye bir kez; bağlantı dosyayı ve hesabı taşır; ciro yazmaz', async () => {
      const f = await make(both, 'royalty', range, 'xlsx');
      const n = await notes(f.id);
      expect(n).toHaveLength(1);
      expect(n[0]).toMatchObject({
        membership_id: both.membershipId,
        account_id: A.accountId,
        kind: 'REPORT_FILE_READY',
        title: 'Rapor dosyanız hazır: Royalty',
        body: 'Excel dosyasını açıp indirebilirsiniz.',
        link: `/panel/raporlar/dosyalar?dosya=${f.id}&hesap=${A.accountId}`,
        read_at: null,
      });
      const mine = (await api(both).get('/notifications').expect(200)).body.items.find((x: { entityId: string }) => x.entityId === f.id);
      expect(mine).toMatchObject({ kind: 'REPORT_FILE_READY', entityType: 'REPORT_FILE', mutable: true, read: false });
      expect(JSON.stringify((await api(A).get('/notifications').expect(200)).body)).not.toContain(f.id);
      expect(JSON.stringify((await api(B, B).get('/notifications').expect(200)).body)).not.toContain(f.id);
      await sleep(100);
      expect(memory.sent.filter((x) => x.entityId === f.id)).toHaveLength(1);
      // E-posta kişi açmadıkça gitmez.
      expect(mail.sent.some((m) => m.text.includes(f.id))).toBe(false);
      expect((await notes((await make(A, 'royalty')).id))[0].body).toBe('CSV dosyasını açıp indirebilirsiniz.');
    });

    it('e-postayı açan kişiye hesabı da taşıyan bağlantıyla e-posta gider', async () => {
      await api(both).put('/notifications/preferences').send({ categories: [{ code: 'REPORTS', inApp: true, push: true, email: true }] }).expect(200);
      try {
        await db.query('UPDATE users SET email_verified_at = now() WHERE id = $1', [both.userId]);
        const f = await make(both, 'ledger');
        await sleep(200);
        const out = mail.sent.filter((m) => m.text.includes(f.id));
        expect(out.map((m) => m.to)).toEqual([both.email]);
        expect(out[0].text).toContain(`/panel/raporlar/dosyalar?dosya=${f.id}&hesap=${A.accountId}`);
      } finally {
        await api(both).put('/notifications/preferences').send({ categories: [{ code: 'REPORTS', inApp: true, push: true, email: false }] }).expect(200);
      }
    });

    it('hazırlanamayan dosya: nedeniyle birlikte tek bildirim', async () => {
      const f = await make(both, 'staff-hours', { from: dayOf(-100), to: D1 });
      const n = await notes(f.id);
      expect(n).toHaveLength(1);
      expect(n[0]).toMatchObject({ kind: 'REPORT_FILE_FAILED', title: 'Rapor dosyası hazırlanamadı: Personel-saat başı satış', body: 'Bu raporun aralığı en fazla 93 gün olabilir.', membership_id: both.membershipId });
    });

    it('alıcının dilinde yazılır; rapor adı ve neden de çevrilir', async () => {
      await db.query(`UPDATE accounts SET languages = ARRAY['tr', 'en'] WHERE id = $1`, [A.accountId]);
      await db.query(`UPDATE memberships SET language = 'en' WHERE id = $1`, [both.membershipId]);
      try {
        const ok = (await notes((await make(both, 'staff-hours')).id))[0];
        expect(ok).toMatchObject({ title: 'Your report file is ready: Sales per staff hour', body: 'You can open and download the CSV file.' });
        const bad = (await notes((await make(both, 'staff-hours', { from: dayOf(-100), to: D1 })).id))[0];
        expect(bad.title).toBe('The report file could not be prepared: Sales per staff hour');
        expect(bad.body).not.toContain('Bu raporun');
        expect(bad.body).toContain('93');
      } finally {
        await db.query(`UPDATE memberships SET language = NULL WHERE id = $1`, [both.membershipId]);
      }
    });

    it('indirince kişinin yalnız kendi bildirimi okundu olur', async () => {
      const f = await make(both, 'ledger');
      await text(f.id, A);
      expect((await notes(f.id))[0].read_at).toBeNull();
      await text(f.id, both);
      expect((await notes(f.id))[0].read_at).not.toBeNull();
    });

    it('üyeliği biten ya da satış izni kalkan kişiye bildirim gitmez', async () => {
      const lost = await queued(kad);
      await revoke(kad, 'SALES_VIEW');
      await files().process(A.accountId, lost);
      expect((await row(lost)).status).toBe('FAILED');
      expect(await notes(lost)).toHaveLength(0);
      await restore(kad);

      const gone = await queued(kad);
      await db.query(`UPDATE memberships SET status = 'DISABLED' WHERE id = $1`, [kad.membershipId]);
      try {
        await files().process(A.accountId, gone);
        expect((await row(gone)).status).toBe('FAILED');
        expect(await notes(gone)).toHaveLength(0);
      } finally {
        await db.query(`UPDATE memberships SET status = 'ACTIVE' WHERE id = $1`, [kad.membershipId]);
      }
    });

    it('hazırlanırken izin kalkarsa dosya biter ama bildirim gitmez', async () => {
      const id = await queued(both);
      const real = depth().export.bind(depth());
      jest.spyOn(depth(), 'export').mockImplementation(async (...a: Parameters<typeof real>) => {
        const out = await real(...a);
        await revoke(both, 'SALES_VIEW');
        return out;
      });
      expect(await files().process(A.accountId, id)).toBe(true);
      expect((await row(id)).status).toBe('READY');
      expect(await notes(id)).toHaveLength(0);
    });

    it('hazırlanırken silinen dosya: bildirim yok, diskte içerik kalmaz', async () => {
      const id = await queued(both);
      const real = depth().export.bind(depth());
      jest.spyOn(depth(), 'export').mockImplementation(async (...a: Parameters<typeof real>) => {
        const out = await real(...a);
        await api(both).delete(`/report-files/${id}`).expect(204);
        return out;
      });
      expect(await files().process(A.accountId, id)).toBe(false);
      expect(await notes(id)).toHaveLength(0);
      expect(onDisk(id)).toBe(false);
    });

    it('kategori ya da tür sessizdeyse bildirim oluşmaz, dosya yine hazırlanır; tercih listesinde kendi satırı var', async () => {
      const prefs = (await api(both).get('/notifications/preferences').expect(200)).body;
      expect(prefs.categories.find((c: { code: string }) => c.code === 'REPORTS')).toEqual({
        code: 'REPORTS',
        label: 'Rapor dosyaları',
        description: 'Arka planda hazırlattığınız rapor dosyası hazır olduğunda ya da hazırlanamadığında.',
        locked: false,
        inApp: true,
        push: true,
        email: false,
      });
      const staff = await invite([{ branchId: A.branchId }], 'Ayşe Çalışan', 'Personel');
      expect((await api(staff).get('/notifications/preferences').expect(200)).body.categories.some((c: { code: string }) => c.code === 'REPORTS')).toBe(false);

      await api(both).put('/notifications/preferences').send({ categories: [{ code: 'REPORTS', inApp: false, push: true }] }).expect(200);
      const off = await make(both, 'ledger');
      expect(off.status).toBe('READY');
      expect(await notes(off.id)).toHaveLength(0);
      await api(both).put('/notifications/preferences').send({ categories: [{ code: 'REPORTS', inApp: true, push: true }] }).expect(200);

      await api(both).post('/notifications/mute-kind').send({ kind: 'REPORT_FILE_READY' }).expect(200);
      expect(await notes((await make(both, 'ledger')).id)).toHaveLength(0);
      expect(await notes((await make(both, 'staff-hours', { from: dayOf(-100), to: D1 })).id)).toHaveLength(1);
      await api(both).post('/notifications/unmute-kind').send({ kind: 'REPORT_FILE_READY' }).expect(200);
      expect(await notes((await make(both, 'ledger')).id)).toHaveLength(1);
    });

    it('sessiz saat: uygulamada hemen görünür, dışarıya saat bitince gider; "atla" kipinde ve ayrılanda gitmez', async () => {
      const svc = app.get(NotificationsService);
      const real = svc.now;
      const NIGHT = new Date('2030-01-15T21:30:00Z');
      const MORNING = new Date('2030-01-16T05:00:30Z');
      const quiet = (mode: string, enabled = true) => api(both).put('/notifications/preferences').send({ quietHours: { enabled, start: '22:00', end: '08:00', timeZone: 'Europe/Istanbul', mode } }).expect(200);
      const sent = (id: string) => memory.sent.filter((x) => (x.link ?? '').includes(id)).length;
      // Bekleyen satır, dosya bittikten sonra ayrı bir işlemde yazılır; yavaş makinede süreye güvenilmez.
      const waiting = async (id: string) => {
        for (let i = 0; i < 100; i++) {
          if ((await db.query(`SELECT 1 FROM notification_outbox WHERE link LIKE '%' || $1 || '%'`, [id])).rowCount) return;
          await sleep(100);
        }
        throw new Error('Bekleyen bildirim yazılmadı');
      };
      try {
        await quiet('DIGEST');
        svc.now = () => NIGHT;
        const f = await make(both, 'ledger');
        await waiting(f.id);
        expect(await notes(f.id)).toHaveLength(1);
        expect(sent(f.id)).toBe(0);
        await svc.releaseDue(MORNING);
        expect(sent(f.id)).toBe(1);

        const left = await make(both, 'ledger');
        await waiting(left.id);
        await db.query(`UPDATE memberships SET status = 'DISABLED' WHERE id = $1`, [both.membershipId]);
        await svc.releaseDue(MORNING);
        await db.query(`UPDATE memberships SET status = 'ACTIVE' WHERE id = $1`, [both.membershipId]);
        await svc.releaseDue(MORNING);
        expect(sent(left.id)).toBe(0);

        await quiet('SKIP');
        const skip = await make(both, 'ledger');
        await sleep(200);
        await svc.releaseDue(MORNING);
        expect(await notes(skip.id)).toHaveLength(1);
        expect(sent(skip.id)).toBe(0);
      } finally {
        svc.now = real;
        await quiet('DIGEST', false);
      }
    });

    it('bildirim hiç yazılamıyorsa dosya başarısız biter, içerik kalmaz, sıradaki dosyalar işlenir', async () => {
      const a = await queued(both);
      const b = await queued(both);
      const svc = app.get(NotificationsService);
      jest.spyOn(svc, 'notifyLocalized').mockImplementation(async (tx, accountId, n) => {
        if (n.entityId !== a) return 0;
        // Gerçek bir yazma hatası: işlem veritabanında bozulur.
        await tx.$executeRaw`INSERT INTO notifications (id) VALUES (NULL)`;
        return 1;
      });
      const r = await files().runAccount(A.accountId);
      expect(r.ready).toBe(1);
      expect(await row(a)).toMatchObject({ status: 'FAILED', error: 'Dosya hazırlanamadı. Süzgeçleri daraltıp yeniden deneyin.' });
      expect(onDisk(a)).toBe(false);
      expect((await row(b)).status).toBe('READY');
      expect(onDisk(b)).toBe(true);
    });
  });

  describe('yarış ve yeniden başlama', () => {
    it('geç kalan ilk deneme: ikinci denemenin kaydı, içeriği ve tek bildirimi değişmez', async () => {
      const id = await queued(both);
      const first = files();
      const second = otherServer();
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      const real = depth().export.bind(depth());
      let calls = 0;
      jest.spyOn(depth(), 'export').mockImplementation(async (...a: Parameters<typeof real>) => {
        calls += 1;
        const late = calls === 1;
        const out = await real(...a);
        if (late) {
          await gate;
          return { ...out, filename: 'gec.csv', body: 'geç kalan içerik' };
        }
        return out;
      });
      const one = first.process(A.accountId, id);
      while (!calls) await sleep(20);
      // Takılmış sayılır; ikinci sunucu, kişi bu arada bir şubeyi kaybetmişken yeniden alır.
      await db.query(`UPDATE report_files SET started_at = now() - interval '1 hour' WHERE id = $1`, [id]);
      await db.query('DELETE FROM membership_units WHERE membership_id = $1 AND branch_id = $2', [both.membershipId, A.branchId]);
      try {
        expect((await second.runAccount(A.accountId)).ready).toBe(1);
        const before = await row(id);
        expect(before).toMatchObject({ status: 'READY', attempts: 2, access_scope: { branchIds: [kadikoyId], permission: null } });
        const content = await text(id, both);
        release();
        expect(await one).toBe(false);
        expect(await row(id)).toEqual(before);
        expect(await text(id, both)).toBe(content);
        expect(content).not.toContain('geç kalan');
        expect(await notes(id)).toHaveLength(1);
      } finally {
        release();
        await db.query('INSERT INTO membership_units (id, account_id, membership_id, branch_id) VALUES (gen_random_uuid(), $1, $2, $3)', [A.accountId, both.membershipId, A.branchId]);
      }
    });

    it('geç kalan ilk deneme, ikincisi hâlâ hazırlanırken biterse de yazamaz; dosyayı ikinci deneme bitirir', async () => {
      const id = await queued(both);
      const release: (() => void)[] = [];
      const real = depth().export.bind(depth());
      jest.spyOn(depth(), 'export').mockImplementation(async (...a: Parameters<typeof real>) => {
        const late = !release.length;
        const gate = new Promise<void>((r) => release.push(r));
        const out = await real(...a);
        await gate;
        return late ? { ...out, filename: 'gec.csv', body: 'geç kalan içerik' } : out;
      });
      const one = files().process(A.accountId, id);
      let two: Promise<{ ready: number }> | undefined;
      try {
        await until(() => release.length === 1);
        // Takılmış sayılır; ikinci sunucu, kişi bu arada bir şubeyi kaybetmişken yeniden alır.
        await db.query(`UPDATE report_files SET started_at = now() - interval '1 hour' WHERE id = $1`, [id]);
        await db.query('DELETE FROM membership_units WHERE membership_id = $1 AND branch_id = $2', [both.membershipId, A.branchId]);
        two = otherServer().runAccount(A.accountId);
        await until(() => release.length === 2);
        const before = await row(id);
        expect(before).toMatchObject({ status: 'RUNNING', attempts: 2, file_name: null, access_scope: null });

        release[0]();
        expect(await one).toBe(false);
        expect(await row(id)).toEqual(before);
        expect(await notes(id)).toHaveLength(0);
        expect(onDisk(id)).toBe(false);

        release[1]();
        expect((await two).ready).toBe(1);
        expect(await row(id)).toMatchObject({ status: 'READY', attempts: 2, access_scope: { branchIds: [kadikoyId], permission: null } });
        expect(await text(id, both)).not.toContain('geç kalan');
        expect(await notes(id)).toHaveLength(1);
      } finally {
        release.forEach((r) => r());
        await Promise.allSettled([one, two]);
        await db.query('INSERT INTO membership_units (id, account_id, membership_id, branch_id) VALUES (gen_random_uuid(), $1, $2, $3)', [A.accountId, both.membershipId, A.branchId]);
      }
    });

    it('dosyayı alırken veritabanı hatası sırayı bozmaz: o dosya beklemede kalır, sonraki hazırlanır', async () => {
      const a = await queued(both);
      const b = await queued(both);
      const server = otherServer();
      jest.spyOn(prisma(), 'run').mockRejectedValueOnce(new Error('Veritabanına ulaşılamadı.'));
      const [first, second] = await Promise.allSettled([server.process(A.accountId, a), server.process(A.accountId, b)]);
      expect(first).toMatchObject({ status: 'rejected', reason: { message: 'Veritabanına ulaşılamadı.' } });
      expect(second).toEqual({ status: 'fulfilled', value: true });
      expect(await row(a)).toMatchObject({ status: 'PENDING', attempts: 0 });
      expect((await row(b)).status).toBe('READY');
      expect(await server.process(A.accountId, a)).toBe(true);
    });

    it('iki sunucu aynı anda alırsa bir kez hazırlanır, bir bildirim gider', async () => {
      const id = await queued(both);
      const done = await Promise.all([files().process(A.accountId, id), otherServer().process(A.accountId, id), files().process(A.accountId, id)]);
      expect(done.filter(Boolean)).toHaveLength(1);
      expect(await row(id)).toMatchObject({ status: 'READY', attempts: 1 });
      expect(await notes(id)).toHaveLength(1);
    });

    it('bir sunucuda dosyalar sırayla hazırlanır', async () => {
      const ids = [await queued(both), await queued(both), await queued(A)];
      const real = depth().export.bind(depth());
      let active = 0;
      let most = 0;
      jest.spyOn(depth(), 'export').mockImplementation(async (...a: Parameters<typeof real>) => {
        most = Math.max(most, ++active);
        await sleep(50);
        try {
          return await real(...a);
        } finally {
          active -= 1;
        }
      });
      expect(await Promise.all(ids.map((id) => files().process(A.accountId, id)))).toEqual([true, true, true]);
      expect(most).toBe(1);
    });

    it('yarıda kalan dosya 5 dakika sonra yeniden alınır; üçüncü zaman aşımı tek başarısızlık bildirimi verir', async () => {
      const id = await queued(both);
      await db.query(`UPDATE report_files SET status = 'RUNNING', attempts = 1, started_at = now() - interval '4 minutes' WHERE id = $1`, [id]);
      await files().runAccount(A.accountId);
      expect((await row(id)).status).toBe('RUNNING');
      await files().runAccount(A.accountId, new Date(Date.now() + 2 * MIN));
      expect(await row(id)).toMatchObject({ status: 'READY', attempts: 2 });
      expect(await notes(id)).toHaveLength(1);

      const dead = await queued(both);
      await db.query(`UPDATE report_files SET status = 'RUNNING', attempts = 3, started_at = now() - interval '6 minutes' WHERE id = $1`, [dead]);
      await Promise.all([files().runAccount(A.accountId), otherServer().runAccount(A.accountId)]);
      await files().runAccount(A.accountId);
      expect(await row(dead)).toMatchObject({ status: 'FAILED', error: 'Dosya hazırlanırken zaman aşımı oldu.' });
      const n = await notes(dead);
      expect(n).toHaveLength(1);
      expect(n[0]).toMatchObject({ kind: 'REPORT_FILE_FAILED', body: 'Dosya hazırlanırken zaman aşımı oldu.' });
    });

    it('sunucu kapanırken: bekleyen dosya beklemede kalır; yarım kalan iş hata bildirimi vermeden zamanlayıcıya kalır', async () => {
      const waiting = await queued(both);
      prisma().closing = true;
      expect(await files().process(A.accountId, waiting)).toBe(false);
      expect(await row(waiting)).toMatchObject({ status: 'PENDING', attempts: 0 });
      prisma().closing = false;

      const cut = jest.spyOn(depth(), 'export').mockImplementation(async () => {
        prisma().closing = true;
        throw new Error('Veritabanı bağlantısı kapandı.');
      });
      expect(await files().process(A.accountId, waiting)).toBe(false);
      expect(await row(waiting)).toMatchObject({ status: 'RUNNING', attempts: 1, error: null });
      expect(await notes(waiting)).toHaveLength(0);

      // Yeniden açılan sunucu yarım kalanı bitirir.
      cut.mockRestore();
      prisma().closing = false;
      await files().runAccount(A.accountId, new Date(Date.now() + 6 * MIN));
      expect((await row(waiting)).status).toBe('READY');
      expect(await notes(waiting)).toHaveLength(1);
    });

    it('başarısızlık yazılırken sunucu kapanırsa kayıt bildirimsiz kapatılmaz; yeniden açılınca nedeniyle bildirilir', async () => {
      const id = await queued(both, 'staff-hours', { from: dayOf(-100), to: D1 });
      jest.spyOn(app.get(NotificationsService), 'notifyLocalized').mockImplementationOnce(async () => {
        prisma().closing = true;
        throw new Error('Veritabanı bağlantısı kapandı.');
      });
      expect(await files().process(A.accountId, id)).toBe(false);
      expect(prisma().closing).toBe(true);
      expect(await row(id)).toMatchObject({ status: 'RUNNING', attempts: 1, error: null, finished_at: null });
      expect(await notes(id)).toHaveLength(0);

      prisma().closing = false;
      await files().runAccount(A.accountId, new Date(Date.now() + 6 * MIN));
      expect(await row(id)).toMatchObject({ status: 'FAILED', attempts: 2, error: 'Bu raporun aralığı en fazla 93 gün olabilir.' });
      expect(await notes(id)).toHaveLength(1);
    });

    it('uygulama kapanırken hazırlanan dosyanın bitmesi beklenir, sıradaki dosyaya başlanmaz', async () => {
      const server = await createTestApp({ mail: new MemoryMailSender() });
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      let closing: Promise<void> | undefined;
      let closed = false;
      try {
        const reports = server.get(SalesDepthService);
        const real = reports.export.bind(reports);
        const spy = jest.spyOn(reports, 'export').mockImplementation(async (...a: Parameters<typeof real>) => {
          await gate;
          return real(...a);
        });
        const create = async () => (await as(server, both.token, A.accountId).post('/report-files').send({ slug: 'ledger', format: 'csv', params: range }).expect(201)).body.id as string;
        const running = await create();
        await until(() => spy.mock.calls.length === 1);
        const waiting = await create();
        closing = server.close().then(() => {
          closed = true;
        });
        await until(() => server.get(PrismaService).closing);
        await sleep(500);
        expect(closed).toBe(false);
        expect((await row(running)).status).toBe('RUNNING');
        release();
        await closing;
        expect(await row(running)).toMatchObject({ status: 'READY', attempts: 1 });
        expect(await notes(running)).toHaveLength(1);
        expect(await row(waiting)).toMatchObject({ status: 'PENDING', attempts: 0 });
        expect(await notes(waiting)).toHaveLength(0);
        expect(spy).toHaveBeenCalledTimes(1);
        // Bekleyeni ayakta kalan sunucu bitirir.
        await files().runAccount(A.accountId);
        expect((await row(waiting)).status).toBe('READY');
      } finally {
        release();
        await (closing ?? server.close());
      }
    });

    it('kapanış başlar başlamaz yeni iş alınmaz', async () => {
      const server = new PrismaService();
      await server.onModuleInit();
      let finish!: () => void;
      void server.trackBackground(new Promise<void>((r) => (finish = r)));
      const closed = server.onModuleDestroy();
      expect(server.closing).toBe(true);
      finish();
      await closed;
    });

    it('dosya hazırlanırken sonraki tur zamanı gelen e-postaları gönderir', async () => {
      const scheduler = app.get(ReportDeliveryScheduler);
      const owner = (await api(A).get('/report-subscriptions/recipients').expect(200)).body.find((r: { email: string }) => r.email === A.email).id;
      const sub = (await api(A).post('/report-subscriptions').send({ name: 'Bekleyen özet', sections: ['totals'], frequency: 'DAILY', sendHour: 8, memberIds: [owner], emails: [] }).expect(201)).body;
      const id = await queued(both);
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      const real = depth().export.bind(depth());
      const spy = jest.spyOn(depth(), 'export').mockImplementation(async (...a: Parameters<typeof real>) => {
        await gate;
        return real(...a);
      });
      const mails = () => mail.sent.filter((m) => m.subject.includes('Bekleyen özet')).length;
      const first = scheduler.tick();
      while (!spy.mock.calls.length) await sleep(20);
      await sleep(300);
      expect(mails()).toBe(0);
      await scheduler.tick(new Date(new Date(sub.nextRunAt).getTime() + MIN));
      expect(mails()).toBe(1);
      expect((await row(id)).status).toBe('RUNNING');
      release();
      await first;
      expect((await row(id)).status).toBe('READY');
      await api(A).delete(`/report-subscriptions/${sub.id}`).expect(204);
    });
  });

  it('başka hesap dosyayı göremez, indiremez, silemez; kapsam bilgisi hiçbir yanıtta yoktur', async () => {
    const f = await make(both, 'staff-hours');
    await api(B, B).get(`/report-files/${f.id}`).expect(404);
    await api(B, B).get(`/report-files/${f.id}/download`).expect(404);
    await api(B, B).delete(`/report-files/${f.id}`).expect(404);
    await api(kad).get(`/report-files/${f.id}/download`).expect(404);
    expect(JSON.stringify((await api(A).get('/report-files').expect(200)).body)).not.toContain('accessScope');
    const log = await db.query(`SELECT meta FROM audit_logs WHERE entity_type = 'REPORT_FILE' AND entity_id = $1`, [f.id]);
    expect(JSON.stringify(log.rows)).not.toContain('branchIds');
    expect((await notes(f.id))).toHaveLength(1);
  });
});
