/**
 * s-rapor (son tur): tarihli royalty oranı, paket platformu hakedişleri ve
 * kanal payları raporunda karşılaştırma, saatlik/günlük satışta bir hafta
 * önceyle kıyas, teslim kaydının değiştirilemezliği, ortalama sepet
 * ayarının anasayfa panosuna uygulanması.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const DAY = 86_400_000;
const dayOf = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
const ist = (day: string, time: string) => `${day}T${time}:00+03:00`;

describe('s-rapor: royalty, hakediş, kıyas', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let kadikoyId: string;
  let mgrToken: string;
  const D = dayOf(-10);
  const D1 = dayOf(-9);
  const W = dayOf(-3); // bir hafta önceki gün: dayOf(-10)
  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const report = async (slug: string, query: Record<string, unknown>) => (await api(A).get(`/sales-reports/${slug}`).query(query).expect(200)).body;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Hakediş Kafe');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === 'Şube Müdürü');
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('sr'), roleId: role.id, units: [{ branchId: kadikoyId }] }).expect(201);
    mgrToken = (
      await request(app.getHttpServer())
        .post('/invitations/accept')
        .send({ token: inv.body.token, fullName: 'Müdür K', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
        .expect(200)
    ).body.accessToken;
    const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: 'Kasa', kind: 'API' }).expect(201);
    const key = (await api(A).post(`/sales-sources/${src.body.id}/keys`).send({ branchId: A.branchId, name: 'Kasa' }).expect(201)).body.key as string;
    await request(app.getHttpServer())
      .post('/integrations/sales')
      .set('Authorization', `Bearer ${key}`)
      .send({
        sales: [
          { externalId: 'S1', receiptNo: '1', soldAt: ist(D, '12:00'), total: 1000, items: [{ name: 'Latte', quantity: 10, unitPrice: 100, category: 'Kahve' }], payments: [{ method: 'Nakit', amount: 1000 }] },
          { externalId: 'S2', receiptNo: '2', soldAt: ist(D1, '12:00'), total: 2000, items: [{ name: 'Latte', quantity: 20, unitPrice: 100, category: 'Kahve' }], payments: [{ method: 'Nakit', amount: 2000 }] },
          { externalId: 'S3', receiptNo: '3', soldAt: ist(W, '12:00'), total: 1500, items: [{ name: 'Latte', quantity: 15, unitPrice: 100, category: 'Kahve' }], payments: [{ method: 'Nakit', amount: 1500 }] },
          // Cariye yazılan büyük adisyon: ortalama sepet ayarı açıkken ortalamaya katılmaz.
          { externalId: 'S4', receiptNo: '4', soldAt: ist(W, '13:00'), total: 9000, items: [{ name: 'Toplu', quantity: 1, unitPrice: 9000, category: 'Yemek' }], payments: [{ method: 'Nakit', amount: 9000 }] },
        ],
      })
      .expect(200);
    await db.query(`UPDATE sale_payments SET method = 'ACCOUNT' WHERE sale_id IN (SELECT id FROM sales WHERE account_id = $1 AND external_id = 'S4')`, [A.accountId]);
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('royalty oranı tarihlidir: her gün o gün geçerli oranla çarpılır; geçmiş listelenir', async () => {
    await api(A).put(`/sales-reports-network/royalty-rates/${A.branchId}`).send({ percent: 5 }).expect(200);
    await api(A).put(`/sales-reports-network/royalty-rates/${A.branchId}`).send({ percent: 10, validFrom: D1 }).expect(200);
    await api(A).put(`/sales-reports-network/royalty-rates/${A.branchId}`).send({ percent: 10, validFrom: 'dun' }).expect(400);
    const r = await report('royalty', { from: D, to: D1 });
    // 1000 TL × %5 + 2000 TL × %10 = 250 TL.
    const row = r.rows.find((x: any) => x.branch === 'Merkez' || x._branchId === A.branchId);
    expect(row).toMatchObject({ net: 300000, royalty: 25000, rateChanges: 1 });
    expect(row.rate).toBeCloseTo(8.33, 2);
    // Yalnız D günü: eski oran.
    expect((await report('royalty', { from: D, to: D })).rows.find((x: any) => x._branchId === A.branchId)).toMatchObject({ rate: 5, royalty: 5000 });
    const rates = (await api(A).get('/sales-reports-network/royalty-rates').expect(200)).body;
    const mine = rates.find((x: any) => x.branchId === A.branchId);
    expect(mine).toMatchObject({ percent: 10, validFrom: D1 });
    expect(mine.history).toEqual([expect.objectContaining({ validFrom: null, percent: 5 }), expect.objectContaining({ validFrom: D1, percent: 10 })]);
    // Tarihli kaydı kaldırmak yalnız o kaydı siler.
    await api(A).put(`/sales-reports-network/royalty-rates/${A.branchId}`).send({ percent: null, validFrom: D1 }).expect(200);
    expect((await report('royalty', { from: D, to: D1 })).rows.find((x: any) => x._branchId === A.branchId)).toMatchObject({ rate: 5, royalty: 15000, rateChanges: 0 });
    // Oran dönem içinde başlıyorsa ilk günler katılmaz ve not düşülür.
    await api(A).put(`/sales-reports-network/royalty-rates/${kadikoyId}`).send({ percent: 3, validFrom: D1 }).expect(200);
    await api(A).put(`/sales-reports-network/royalty-rates/${A.branchId}`).send({ percent: null }).expect(200);
    await api(A).put(`/sales-reports-network/royalty-rates/${A.branchId}`).send({ percent: 4, validFrom: D1 }).expect(200);
    const late = await report('royalty', { from: D, to: D1 });
    expect(late.rows.find((x: any) => x._branchId === A.branchId)).toMatchObject({ royalty: 8000 });
    expect(late.notes.join(' ')).toContain('oran tanımlı değil');
    const logs = await db.query(`SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'sales.royalty_rate_set' ORDER BY created_at`, [A.accountId]);
    expect(logs.rows.some((x) => x.meta.validFrom === D1)).toBe(true);
  });

  it('hakediş: girilir, şube kapsamı ve izin denetlenir, kanal payları raporunda tahminle karşılaştırılır', async () => {
    const body = { branchId: A.branchId, platform: 'Yemeksepeti', periodFrom: D, periodTo: D1, payoutAmount: 85000, commissionAmount: 15000, note: 'Ekstre 12' };
    await api({ token: mgrToken }).post('/sales-reports-network/channel-settlements').send(body).expect(403);
    await api(A).post('/sales-reports-network/channel-settlements').send({ ...body, periodFrom: D1, periodTo: D }).expect(400);
    await api(A).post('/sales-reports-network/channel-settlements').send({ ...body, payoutAmount: 1.5 }).expect(400);
    const created = (await api(A).post('/sales-reports-network/channel-settlements').send(body).expect(201)).body;
    // Rapor aralığını aşan kayıt karşılaştırmaya girmez, notta sayılır.
    await api(A).post('/sales-reports-network/channel-settlements').send({ ...body, periodFrom: dayOf(-40), periodTo: D1, payoutAmount: 1 }).expect(201);
    const list = (await api(A).get('/sales-reports-network/channel-settlements').query({ from: D, to: D1 }).expect(200)).body;
    expect(list).toHaveLength(2);
    expect(list.find((x: any) => x.id === created.id)).toMatchObject({ platform: 'Yemeksepeti', payoutAmount: 85000, commissionAmount: 15000, canManage: true, branchName: 'Merkez' });
    // Müdür Merkez'i göremez.
    expect((await api({ token: mgrToken }).get('/sales-reports-network/channel-settlements').query({ from: D, to: D1 }).expect(200)).body).toEqual([]);
    const r = await report('channels', { from: D, to: D1 });
    const sec = r.sections[0];
    expect(sec.columns.map((c: any) => c.key)).toEqual(expect.arrayContaining(['payout', 'actualCommission', 'diff']));
    // Satışı olmayan platform da hakedişiyle görünür; fark = hakediş − komisyon sonrası (0).
    expect(sec.rows.find((x: any) => x.label === 'Yemeksepeti')).toMatchObject({ payout: 85000, actualCommission: 15000, diff: 85000 });
    expect(r.notes.join(' ')).toContain('1 hakediş kaydı');
    await api({ token: mgrToken }).delete(`/sales-reports-network/channel-settlements/${created.id}`).expect(403);
    await api(A).delete(`/sales-reports-network/channel-settlements/${created.id}`).expect(204);
    const logs = await db.query(`SELECT action FROM audit_logs WHERE account_id = $1 AND action LIKE 'sales.channel_settlement%'`, [A.accountId]);
    expect(logs.rows.map((x) => x.action).sort()).toEqual(['sales.channel_settlement_created', 'sales.channel_settlement_created', 'sales.channel_settlement_deleted']);
  });

  it('saatlik ve günlük satışta önceki haftanın aynı günüyle kıyas bölümü', async () => {
    const hourly = await report('matrix', { from: W, to: W, bucket: 'hour', dim: 'total' });
    const h = hourly.sections.find((s: any) => s.title.startsWith('Önceki haftanın aynı günüyle kıyas'));
    expect(h).toBeTruthy();
    expect(h.rows.find((x: any) => x.label === '12:00')).toMatchObject({ current: 150000, previous: 100000, diff: 50000, change: 50 });
    const daily = await report('matrix', { from: W, to: W, bucket: 'day', dim: 'total' });
    const d = daily.sections.find((s: any) => s.title === 'Önceki haftanın aynı günüyle kıyas');
    expect(d.rows).toEqual([expect.objectContaining({ label: W, previousDay: D, current: 1050000, previous: 100000 })]);
  });

  it('teslim kaydı değiştirilemez (veritabanı tetikleyicisi)', async () => {
    const sub = await db.query(
      `INSERT INTO report_subscriptions (id, account_id, name, frequency, send_hour, owner_user_id, owner_name, next_run_at, updated_at)
       VALUES (gen_random_uuid(), $1, 'Deneme', 'DAILY', 8, $2, 'Sahip', now(), now()) RETURNING id`,
      [A.accountId, A.userId],
    );
    const del = await db.query(
      `INSERT INTO report_deliveries (id, account_id, subscription_id, run_key, recipient, status, subject) VALUES (gen_random_uuid(), $1, $2, 'D:x', 'a@b.test', 'SKIPPED', 'Konu') RETURNING id`,
      [A.accountId, sub.rows[0].id],
    );
    await expect(db.query(`UPDATE report_deliveries SET status = 'SENT' WHERE id = $1`, [del.rows[0].id])).rejects.toThrow('Teslim kaydı değiştirilemez');
    // Abonelik silinince kayıtlar yine silinir.
    await db.query(`DELETE FROM report_subscriptions WHERE id = $1`, [sub.rows[0].id]);
    expect((await db.query(`SELECT 1 FROM report_deliveries WHERE id = $1`, [del.rows[0].id])).rowCount).toBe(0);
  });

  it('ortalama sepet ayarı anasayfa panosunun dönem ortalamasına da uygulanır', async () => {
    const before = (await api(A).get('/overview/period').query({ preset: 'custom', from: W, to: W, branchId: A.branchId }).expect(200)).body;
    expect(before.sales.total.avgBasket).toBe(525000); // (1500 + 9000) / 2
    const layer = await db.query(`SELECT settings FROM pos_settings WHERE business_id = $1`, [A.businessId]);
    if (layer.rowCount) await db.query(`UPDATE pos_settings SET settings = settings || '{"averageExcludesAccountAndTreat": true}'::jsonb WHERE business_id = $1`, [A.businessId]);
    else
      await db.query(`INSERT INTO pos_settings (id, account_id, business_id, settings, updated_at) VALUES (gen_random_uuid(), $1, $2, '{"averageExcludesAccountAndTreat": true}'::jsonb, now())`, [A.accountId, A.businessId]);
    const after = (await api(A).get('/overview/period').query({ preset: 'custom', from: W, to: W, branchId: A.branchId }).expect(200)).body;
    expect(after.sales.total.avgBasket).toBe(150000);
    expect(after.sales.total.net).toBe(before.sales.total.net);
    expect(after.sales.branches[0].avgBasket).toBe(150000);
  });
});
