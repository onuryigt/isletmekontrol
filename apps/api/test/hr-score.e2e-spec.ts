/**
 * 54. aşama: İK karnesi. Puanların kayıtlardan hesaplanması, ağırlık ayarı,
 * "dönemin en iyisi", personelin kendi karnesi (ayarla), dışa aktarma ve
 * hesaplar arası ayrım. Kayıtlar veritabanına doğrudan yazılır (geçmiş günler).
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

describe('İK karnesi', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let db: Client;
  let ayse: { token: string; membershipId: string };
  let mehmet: { token: string; membershipId: string };
  let mgr: { token: string; membershipId: string };
  const api = (p: { token: string }, account: SignedUp = A) => as(app, p.token, account.accountId);
  // Geçen ayın 1-10'u: her gün 09:00-17:00 (İstanbul) vardiya.
  const now = new Date();
  const base = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const day = (i: number) => new Date(base.getTime() + i * 86_400_000);
  const at = (i: number, h: number, m = 0) => new Date(day(i).getTime() + (h - 3) * 3_600_000 + m * 60_000);
  const from = day(0).toISOString().slice(0, 10);
  const to = day(9).toISOString().slice(0, 10);

  async function invite(roleName: string, units: object[], name: string) {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('karne'), roleId: role.id, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken as string, membershipId: acc.body.membershipId as string };
  }

  async function shift(mid: string, i: number, clockIn: Date | null, clockOut?: Date) {
    await db.query(
      `INSERT INTO shifts (id, account_id, branch_id, membership_id, starts_at, ends_at, created_by_id, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, now())`,
      [A.accountId, A.branchId, mid, at(i, 9), at(i, 17), A.userId],
    );
    if (clockIn) {
      await db.query(
        `INSERT INTO attendance_records (id, account_id, branch_id, membership_id, clock_in_at, clock_out_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, now())`,
        [A.accountId, A.branchId, mid, clockIn, clockOut ?? at(i, 17)],
      );
    }
  }

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Karne Kafe');
    B = await signup(app, 'Başka Kafe');
    ayse = await invite('Personel', [{ branchId: A.branchId }], 'Ayşe Dakik');
    mehmet = await invite('Personel', [{ branchId: A.branchId }], 'Mehmet Geç');
    mgr = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Kişi');
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    for (let i = 0; i < 5; i++) await shift(ayse.membershipId, i, at(i, 8, 55));
    // Mehmet: 2 zamanında, 2 geç (20 dk), 1 gelmedi.
    await shift(mehmet.membershipId, 0, at(0, 9));
    await shift(mehmet.membershipId, 1, at(1, 9, 2));
    await shift(mehmet.membershipId, 2, at(2, 9, 20));
    await shift(mehmet.membershipId, 3, at(3, 9, 25));
    await shift(mehmet.membershipId, 4, null);
    // Mehmet'e bir uyarı, Ayşe'ye bir teşekkür.
    for (const [mid, kind] of [
      [mehmet.membershipId, 'WARNING'],
      [ayse.membershipId, 'COMMENDATION'],
    ]) {
      await db.query(
        `INSERT INTO member_records (id, account_id, membership_id, kind, occurred_on, title, created_by_name, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, 'Kayıt', 'Sahip', now())`,
        [A.accountId, mid, kind, day(2)],
      );
    }
    // Ayşe'nin görevi zamanında bitti ve 5 aldı; Mehmet'inki bitmedi.
    await db.query(
      `INSERT INTO tasks (id, account_id, branch_id, assignee_id, title, due_at, status, completed_at, rating, created_by_id, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3, 'Vitrin', $4, 'DONE', $5, 5, $6, now()),
              (gen_random_uuid(), $1, $2, $7, 'Depo', $4, 'OPEN', NULL, NULL, $6, now())`,
      [A.accountId, A.branchId, ayse.membershipId, at(3, 17), at(3, 12), A.userId, mehmet.membershipId],
    );
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('puanlar kayıtlardan hesaplanır; dönemin en iyisi seçilir', async () => {
    const r = await api(A).get(`/hr-score?from=${from}&to=${to}`).expect(200);
    const a = r.body.rows.find((x: any) => x.membershipId === ayse.membershipId);
    const m = r.body.rows.find((x: any) => x.membershipId === mehmet.membershipId);
    expect(a.metrics).toMatchObject({ punctuality: 5, attendance: 5, tasks: 5, taskRating: 5, records: 5 });
    expect(m.facts).toMatchObject({ shifts: 5, onTime: 2, late: 2, absent: 1, tasksDue: 1, tasksOnTime: 0, warnings: 1 });
    expect(m.metrics).toMatchObject({ punctuality: 2.5, attendance: 3.5, tasks: 0, records: 4 });
    expect(m.metrics.taskRating).toBeNull();
    expect(a.score).toBeGreaterThan(m.score);
    expect(r.body.best).toMatchObject({ membershipId: ayse.membershipId });
    // Hiç vardiyası olmayan müdürün genel puanı yok.
    expect(r.body.rows.find((x: any) => x.membershipId === mgr.membershipId).score).toBeNull();
  });

  it('ağırlıklar işletme ayarıdır; değişince puan değişir ve kaydedilir', async () => {
    await api(A).put('/hr-score/settings').send({ businessId: A.businessId, weights: { punctuality: 101 } }).expect(400);
    await api(A).put('/hr-score/settings').send({ businessId: A.businessId, weights: { bilinmeyen: 5 } }).expect(400);
    await api(mgr).put('/hr-score/settings').send({ businessId: A.businessId, graceMinutes: 30 }).expect(403);
    const zero = { punctuality: 100, attendance: 0, breaks: 0, tasks: 0, taskRating: 0, inspection: 0, records: 0 };
    await api(A).put('/hr-score/settings').send({ businessId: A.businessId, weights: zero }).expect(200);
    const r = await api(A).get(`/hr-score?from=${from}&to=${to}&membershipId=${mehmet.membershipId}`).expect(200);
    expect(r.body.rows).toHaveLength(1);
    expect(r.body.rows[0].score).toBe(2.5);
    // Tolerans 30 dakikaya çıkınca geç kalmalar zamanında sayılır.
    await api(A).put('/hr-score/settings').send({ businessId: A.businessId, graceMinutes: 30 }).expect(200);
    const r2 = await api(A).get(`/hr-score?from=${from}&to=${to}&membershipId=${mehmet.membershipId}`).expect(200);
    expect(r2.body.rows[0].metrics.punctuality).toBe(5);
    const s = await api(A).get(`/hr-score/settings?businessId=${A.businessId}`).expect(200);
    expect(s.body).toMatchObject({ graceMinutes: 30, staffCanSee: false, canEdit: true });
    const log = await api(A).get('/audit-trail?action=hr_score.settings_updated').expect(200);
    expect(log.body.items.length).toBeGreaterThanOrEqual(2);
  });

  it('personel varsayılan olarak kendi karnesini göremez; ayar açılınca yalnız kendisininkini görür', async () => {
    await api(ayse).get('/hr-score').expect(403);
    await api(ayse).get(`/hr-score/me?from=${from}&to=${to}`).expect(403);
    await api(A).put('/hr-score/settings').send({ businessId: A.businessId, staffCanSee: true }).expect(200);
    const mine = await api(ayse).get(`/hr-score/me?from=${from}&to=${to}`).expect(200);
    expect(mine.body.rows).toHaveLength(1);
    expect(mine.body.rows[0].membershipId).toBe(ayse.membershipId);
    expect(mine.body.best).toBeNull();
  });

  it('şube müdürü rapor ve personel izniyle görür', async () => {
    const r = await api(mgr).get(`/hr-score?from=${from}&to=${to}`).expect(200);
    expect(r.body.rows.map((x: any) => x.membershipId)).toEqual(expect.arrayContaining([ayse.membershipId, mehmet.membershipId]));
  });

  it('denetim puanı yalnız dönemdeki çalışmayla ağırlıklanır; dönem sonrası giriş puanı değiştirmez', async () => {
    const other = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'İkinci şube' }).expect(201)).body.id;
    const form = (await db.query(`INSERT INTO inspection_forms (id, account_id, name, created_by_id, updated_at) VALUES (gen_random_uuid(), $1, 'Form', $2, now()) RETURNING id`, [A.accountId, A.userId])).rows[0].id;
    for (const [branch, pct] of [[A.branchId, 100], [other, 0]]) {
      await db.query(`INSERT INTO inspections (id, account_id, branch_id, form_id, form_name, status, planned_day, completed_at, pass_pct, score_pct, created_by_id, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, 'Form', 'COMPLETED', $4, $5, 70, $6, $7, now())`, [A.accountId, branch, form, day(2), at(2, 12), pct, A.userId]);
    }
    const work = (branch: string, i: number) => db.query(`INSERT INTO attendance_records (id, account_id, branch_id, membership_id, clock_in_at, clock_out_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, now())`, [A.accountId, branch, mgr.membershipId, at(i, 9), at(i, 17)]);
    const score = async () => (await api(A).get(`/hr-score?from=${from}&to=${to}`).expect(200)).body.rows.find((x: any) => x.membershipId === mgr.membershipId).metrics.inspection;
    await work(A.branchId, 9);
    expect(await score()).toBe(5);
    await work(other, 10); // dönem 9. günde bitti
    expect(await score()).toBe(5);
  });

  it('Excel ve PDF dışa aktarılır', async () => {
    const bin = (req: request.Test) =>
      req.buffer(true).parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    const x = await bin(api(A).get(`/hr-score?from=${from}&to=${to}&format=xlsx`)).expect(200);
    expect((x.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    const p = await bin(api(A).get(`/hr-score?from=${from}&to=${to}&format=pdf`)).expect(200);
    expect((p.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('hesaplar arası ayrım: B hesabı A işletmesini ve kişisini göremez', async () => {
    await api(B, B).get(`/hr-score?businessId=${A.businessId}`).expect(404);
    await api(B, B).get(`/hr-score?membershipId=${ayse.membershipId}`).expect(404);
    await api(B, B).get(`/hr-score/settings?businessId=${A.businessId}`).expect(404);
    await api(B, B).put('/hr-score/settings').send({ businessId: A.businessId, staffCanSee: false }).expect(404);
    const own = await api(B, B).get('/hr-score').expect(200);
    expect(own.body.rows.map((x: any) => x.membershipId)).not.toContain(ayse.membershipId);
    const app2 = new Client({ connectionString: testEnv().appUrl });
    await app2.connect();
    try {
      await app2.query('BEGIN');
      await app2.query(`SELECT set_config('app.account_id', $1, true)`, [B.accountId]);
      expect((await app2.query('SELECT id FROM hr_score_settings')).rows).toHaveLength(0);
      await app2.query('ROLLBACK');
    } finally {
      await app2.end();
    }
  });
});
