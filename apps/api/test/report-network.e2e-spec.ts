/**
 * rapor3: personel ve şube ağı raporları (personel-saat başı satış,
 * olağandışı ikram, şube satış adetleri, personel demografisi, royalty) ve
 * kişinin kendi rapor kısayolları. Şube gelir raporunda servis ve zayi
 * sütunları. Hesap yalıtımı, şube kapsamı, tek işletmede kapalılık, küçük
 * grup gizleme ve işlem geçmişi.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';
// eslint-disable-next-line import/order
import { NETWORK_REPORTS } from '../src/sales/dto';

const DAY = 86_400_000;
const dayOf = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
const ist = (day: string, time: string) => `${day}T${time}:00+03:00`;

describe('personel ve şube ağı raporları', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let mgrToken: string;
  let staffToken: string;
  let ownerMembership: string;
  const D = dayOf(-3);
  const D1 = dayOf(-2);
  const range = { from: D, to: D1 };

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const push = (key: string) => request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key}`);
  const report = async (slug: string, query: Record<string, unknown> = {}, who: { token: string } = A, account = A) =>
    (await api(who, account).get(`/sales-reports/${slug}`).query({ ...range, ...query }).expect(200)).body;
  const card = (body: any, key: string) => body.cards.find((c: any) => c.key === key)?.value;

  async function keyFor(branchId: string) {
    const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: `Kasa ${branchId.slice(0, 4)}`, kind: 'API' }).expect(201);
    return (await api(A).post(`/sales-sources/${src.body.id}/keys`).send({ branchId, name: 'Kasa' }).expect(201)).body.key as string;
  }

  async function invite(roleName: string, branchId: string, name: string) {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('ag'), roleId: role.id, units: [{ branchId }] }).expect(201);
    const res = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    const m = await db.query(`SELECT m.id FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.account_id = $1 AND u.full_name = $2`, [A.accountId, name]);
    return { token: res.body.accessToken as string, membershipId: m.rows[0].id as string };
  }

  async function profile(membershipId: string, birth: string, gender: string) {
    await db.query(
      `INSERT INTO member_profiles (id, account_id, membership_id, birth_date, gender, created_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3::date, $4, now(), now())`,
      [A.accountId, membershipId, birth, gender],
    );
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Ağ Kafe');
    B = await signup(app, 'Tek Kafe');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    mgrToken = (await invite('Şube Müdürü', kadikoyId, 'Müdür Kadıköy')).token;
    const s1 = await invite('Personel', A.branchId, 'Ayşe Çalışan');
    const s2 = await invite('Personel', A.branchId, 'Fatma Çalışan');
    const s3 = await invite('Personel', A.branchId, 'Zeynep Çalışan');
    const s4 = await invite('Personel', A.branchId, 'Ahmet Çalışan');
    staffToken = s1.token;
    const year = new Date().getUTCFullYear();
    await profile(s1.membershipId, `${year - 30}-01-01`, 'FEMALE');
    await profile(s2.membershipId, `${year - 28}-01-01`, 'FEMALE');
    await profile(s3.membershipId, `${year - 27}-01-01`, 'FEMALE');
    await profile(s4.membershipId, `${year - 40}-01-01`, 'MALE');
    ownerMembership = (await db.query(`SELECT id FROM memberships WHERE account_id = $1 AND user_id = $2`, [A.accountId, A.userId])).rows[0].id;

    const merkezKey = await keyFor(A.branchId);
    const kadikoyKey = await keyFor(kadikoyId);
    await push(merkezKey)
      .send({
        sales: [
          {
            externalId: 'N1', receiptNo: '3001', soldAt: ist(D, '12:00'), total: 400, serviceCharge: 20, staff: { id: 'G1', name: 'Ali Garson' },
            items: [
              { name: 'Latte', quantity: 2, unitPrice: 90, category: 'Kahve' },
              { name: 'Tatlı', quantity: 2, unitPrice: 110, category: 'Tatlı' },
              { name: 'Pasta', quantity: 3, unitPrice: 100, category: 'Tatlı', treat: true },
              { name: 'Tost', quantity: 1, unitPrice: 70, category: 'Yemek', waste: true, sentToKitchen: true },
            ],
            payments: [{ method: 'Nakit', amount: 400 }],
          },
          { externalId: 'N2', receiptNo: '3002', soldAt: ist(D, '13:00'), total: 200, staff: { id: 'G2', name: 'Veli Garson' }, items: [{ name: 'Latte', quantity: 2, unitPrice: 100, category: 'Kahve' }], payments: [{ method: 'Nakit', amount: 200 }] },
          { externalId: 'N3', receiptNo: '3003', soldAt: ist(D1, '13:00'), total: 300, staff: { id: 'G2', name: 'Veli Garson' }, items: [{ name: 'Latte', quantity: 3, unitPrice: 100, category: 'Kahve' }, { name: 'Su', quantity: 1, unitPrice: 10, category: 'İçecek', treat: true }], payments: [{ method: 'Nakit', amount: 300 }] },
          { externalId: 'N4', receiptNo: '3004', soldAt: ist(D1, '14:00'), total: 250, staff: { id: 'G3', name: 'Can Garson' }, items: [{ name: 'Latte', quantity: 2, unitPrice: 125, category: 'Kahve' }], payments: [{ method: 'Nakit', amount: 250 }] },
        ],
      })
      .expect(200);
    await push(kadikoyKey)
      .send({ sales: [{ externalId: 'K1', receiptNo: '9001', soldAt: ist(D, '10:00'), total: 500, staff: { id: 'K9', name: 'Kadıköy Garson' }, items: [{ name: 'Latte', quantity: 5, unitPrice: 100, category: 'Kahve' }], payments: [{ method: 'Nakit', amount: 500 }] }] })
      .expect(200);
    // Fişi kapatan personel: N1 hesap sahibine eşlenmiş olsun; sahibinin Merkez'de 4 saatlik giriş-çıkışı var (30 dk mola).
    await db.query(`UPDATE sales SET staff_membership_id = $1 WHERE account_id = $2 AND external_id = 'N1'`, [ownerMembership, A.accountId]);
    const rec = await db.query(
      `INSERT INTO attendance_records (id, account_id, branch_id, membership_id, clock_in_at, clock_out_at, created_at, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3, $4::timestamptz, $5::timestamptz, now(), now()) RETURNING id`,
      [A.accountId, A.branchId, ownerMembership, ist(D, '10:00'), ist(D, '14:30')],
    );
    await db.query(
      `INSERT INTO attendance_breaks (id, account_id, attendance_record_id, membership_id, started_at, ended_at, limit_minutes, created_at, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3, $4::timestamptz, $5::timestamptz, 30, now(), now())`,
      [A.accountId, rec.rows[0].id, ownerMembership, ist(D, '12:00'), ist(D, '12:30')],
    );
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('rapor listesinde yeni raporlar var; tek işletmeli hesapta şube ağı raporları listelenmez ve açılmaz', async () => {
    const mine = (await api(A).get('/sales-reports').expect(200)).body.map((c: any) => c.slug);
    for (const slug of NETWORK_REPORTS) expect(mine).toContain(slug);
    const single = (await api(B, B).get('/sales-reports').expect(200)).body.map((c: any) => c.slug);
    expect(single).not.toContain('royalty');
    expect(single).not.toContain('branch-sell-counts');
    expect(single).toContain('staff-hours');
    await api(B, B).get('/sales-reports/royalty').query(range).expect(403);
    await api(B, B).get('/sales-reports/branch-sell-counts').query(range).expect(403);
    await api(B, B).get('/sales-reports-network/royalty-rates').expect(403);
  });

  it('şube gelir raporunda servis ücreti ve zayi sütunları ve önceki döneme göre değişim', async () => {
    const r = await report('branches');
    expect(r.columns.map((c: any) => c.key)).toEqual(expect.arrayContaining(['service', 'waste', 'prevNet', 'change']));
    const merkez = r.rows.find((x: any) => x.branch === 'Merkez');
    expect(merkez).toMatchObject({ service: 2000, waste: 7000 });
    expect(r.totals).toMatchObject({ service: 2000, waste: 7000 });
    expect(typeof r.generatedAt).toBe('string');
  });

  it('personel-saat başı satış: kişi ve şube kırılımı, mola düşülür', async () => {
    const hours = 4;
    const byStaff = await report('staff-hours');
    const owner = byStaff.rows.find((x: any) => x.staff === 'Hesap Sahibi');
    expect(owner).toMatchObject({ hours, net: 40000, receipts: 1, branch: 'Merkez', perHour: Math.round(40000 / hours) });
    const byBranch = await report('staff-hours', { groupBy: 'branch' });
    const merkez = byBranch.rows.find((x: any) => x.branch === 'Merkez');
    expect(merkez).toMatchObject({ hours, net: 115000, receipts: 4, staff: 1, perHour: Math.round(115000 / hours) });
    // Kadıköy'de çalışma kaydı yok: saat başı boş.
    expect(byBranch.rows.find((x: any) => x.branch === 'Kadıköy')).toMatchObject({ hours: 0, perHour: null });
    const x = await api(A).get('/sales-reports/staff-hours/export').query({ ...range, format: 'xlsx' }).expect(200);
    expect(x.headers['content-type']).toContain('spreadsheetml');
    // Şube müdürü yalnız kendi şubesini görür.
    const m = await report('staff-hours', { groupBy: 'branch' }, { token: mgrToken });
    expect(JSON.stringify(m)).not.toContain('Merkez');
    await api({ token: mgrToken }).get('/sales-reports/staff-hours').query({ ...range, branchId: A.branchId }).expect(403);
  });

  it('olağandışı ikram: eşik üstü personel-gün nedeniyle listelenir; eşik ve en az tutar ayarlanır', async () => {
    const r = await report('unusual-treats');
    // Personel-günler: G1/D 300 TL, G2/D 0, G2/D1 10 TL, G3/D1 0 (Merkez) ve Kadıköy 0 → ortalama 62 TL.
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ day: D, staff: 'Ali Garson', branch: 'Merkez', treat: 30000, treatQty: 3 });
    expect(r.rows[0].reason).toContain('kat');
    expect(r.rows[0]._link).toMatchObject({ slug: 'items', params: { staff: expect.stringContaining('G1'), treated: 'yes', from: D, to: D } });
    // Bağlantı o günün ikram kalemlerini açar.
    const drill = await report('items', r.rows[0]._link.params);
    expect(drill.rows.map((x: any) => x.name)).toEqual(['Pasta']);
    expect(card(r, 'flagged')).toBe(1);
    // Çok yüksek eşik: hiçbiri; en az tutar 0 ve düşük kat: küçük ikram da oranla işaretlenebilir.
    expect((await report('unusual-treats', { factor: 10 })).rows).toHaveLength(0);
    await api(A).get('/sales-reports/unusual-treats').query({ ...range, factor: 0.5 }).expect(400);
    const other = await report('unusual-treats', {}, B, B);
    expect(other.rows).toEqual([]);
    expect(JSON.stringify(other)).not.toContain('Ali Garson');
  });

  it('şube satış adetleri: ürün × şube matrisi, ölçü değişir, kapsam süzülür', async () => {
    const r = await report('branch-sell-counts');
    const latte = r.rows.find((x: any) => x.name === 'Latte');
    expect(latte).toMatchObject({ [`b_${A.branchId}`]: 9, [`b_${kadikoyId}`]: 5, total: 14 });
    expect(r.rows.find((x: any) => x.name === 'Tost')).toBeUndefined();
    const rev = await report('branch-sell-counts', { measure: 'revenue' });
    expect(rev.rows.find((x: any) => x.name === 'Latte')).toMatchObject({ [`b_${kadikoyId}`]: 50000 });
    const m = await report('branch-sell-counts', {}, { token: mgrToken });
    expect(m.columns.map((c: any) => c.label)).not.toContain('Merkez');
    expect(m.rows.map((x: any) => x.name)).toEqual(['Latte']);
  });

  it('şube satış adetleri grafiği: şube başına adet ya da ciro, toplam satırıyla aynı; tek şube görende grafik yok', async () => {
    const r = await report('branch-sell-counts');
    const chart = (x: any) => Object.fromEntries(x.chart.labels.map((l: string, i: number) => [l, x.chart.series[0].values[i]]));
    // Merkez: 9 latte + 2 tatlı + 3 ikram pasta + 1 ikram su; zayi tost sayılmaz.
    expect(r.chart).toMatchObject({ kind: 'number', series: [{ name: 'Adet' }] });
    expect(chart(r)).toEqual({ Merkez: 15, Kadıköy: 5 });
    expect(chart(r)).toEqual({ Merkez: r.totals[`b_${A.branchId}`], Kadıköy: r.totals[`b_${kadikoyId}`] });
    const rev = await report('branch-sell-counts', { measure: 'revenue' });
    expect(rev.chart).toMatchObject({ kind: 'money', series: [{ name: 'Ciro' }] });
    expect(chart(rev)).toMatchObject({ Kadıköy: 50_000 });
    expect((await report('branch-sell-counts', {}, { token: mgrToken })).chart).toBeUndefined();
  });

  it('personel demografisi: yalnız toplu sayılar, 3 kişiden az grup ve onu ele verecek komşu grup gizlenir', async () => {
    const r = await report('staff-demographics', { branchId: A.branchId });
    const gender = r.rows.filter((x: any) => x.dimension === 'Cinsiyet');
    // 3 kadın, 1 erkek: erkek gizlenir; tek gizli grup toplamdan bulunmasın diye kadın da gizlenir.
    // Boyutta görünen grup kalmayınca adlar da gizlenir.
    expect(gender).toEqual([{ dimension: 'Cinsiyet', group: 'Bütün gruplar (gizli)', count: null, share: null }]);
    expect(JSON.stringify(r)).not.toMatch(/Erkek|Kadın/);
    for (const row of r.rows) expect(row.count === null || row.count >= 3).toBe(true);
    const text = JSON.stringify(r);
    for (const name of ['Ayşe', 'Fatma', 'Zeynep', 'Ahmet']) expect(text).not.toContain(name);
    // Personel rolü özlük iznine sahip değil.
    await api({ token: staffToken }).get('/sales-reports/staff-demographics').expect(403);
    // Tek kişilik hesap: dağılım hiç gösterilmez.
    expect((await report('staff-demographics', {}, B, B)).rows).toEqual([]);
  });

  it('royalty: oran şube başına ayarlanır, işlem geçmişine yazılır, yetkisiz değiştiremez', async () => {
    await api(A).put(`/sales-reports-network/royalty-rates/${A.branchId}`).send({ percent: 5 }).expect(200);
    await api(A).put(`/sales-reports-network/royalty-rates/${A.branchId}`).send({ percent: 60 }).expect(400);
    await api({ token: mgrToken }).put(`/sales-reports-network/royalty-rates/${A.branchId}`).send({ percent: 1 }).expect(403);
    await api(B, B).put(`/sales-reports-network/royalty-rates/${A.branchId}`).send({ percent: 1 }).expect(403);
    const rates = (await api(A).get('/sales-reports-network/royalty-rates').expect(200)).body;
    expect(rates.find((x: any) => x.branchId === A.branchId)).toMatchObject({ percent: 5, canManage: true });
    expect(rates.find((x: any) => x.branchId === kadikoyId)).toMatchObject({ percent: null });
    const r = await report('royalty');
    expect(r.rows.find((x: any) => x.branch === 'Merkez')).toMatchObject({ net: 115000, rate: 5, royalty: 5750 });
    expect(r.rows.find((x: any) => x.branch === 'Kadıköy')).toMatchObject({ rate: null, royalty: null });
    expect(card(r, 'missing')).toBe(1);
    const logs = await db.query(`SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'sales.royalty_rate_set'`, [A.accountId]);
    expect(logs.rows.map((x) => x.meta)).toEqual([expect.objectContaining({ before: null, after: 5 })]);
    await api(A).put(`/sales-reports-network/royalty-rates/${A.branchId}`).send({ percent: null }).expect(200);
    expect((await report('royalty')).rows.find((x: any) => x.branch === 'Merkez').rate).toBeNull();
  });

  it('kısayollar kişiye aittir: ekleme, aynı adres tekrar eklenmez, panel dışı adres reddedilir, kaldırma', async () => {
    const path = `/panel/satis-raporlari/royalty?from=${D}`;
    const a = (await api(A).post('/report-shortcuts').send({ path, title: 'Royalty' }).expect(201)).body;
    const again = (await api(A).post('/report-shortcuts').send({ path, title: 'Royalty' }).expect(201)).body;
    expect(again.id).toBe(a.id);
    await api(A).post('/report-shortcuts').send({ path: 'https://kotu.example/panel', title: 'X' }).expect(400);
    await api(A).post('/report-shortcuts').send({ path: '/panel/../giris', title: 'X' }).expect(400);
    expect((await api(A).get('/report-shortcuts').expect(200)).body).toEqual([expect.objectContaining({ path, title: 'Royalty' })]);
    // Aynı hesaptaki başka kişi görmez, silemez; başka hesap da silemez.
    expect((await api({ token: staffToken }).get('/report-shortcuts').expect(200)).body).toEqual([]);
    await api({ token: staffToken }).delete(`/report-shortcuts/${a.id}`).expect(404);
    await api(B, B).delete(`/report-shortcuts/${a.id}`).expect(404);
    await api(A).delete(`/report-shortcuts/${a.id}`).expect(204);
    expect((await api(A).get('/report-shortcuts').expect(200)).body).toEqual([]);
  });

  it('kayıtlı raporun adı ve dönemi değişir, sırası kalır; aynı görünüm iki kez kaydedilmez', async () => {
    const base = '/panel/satis-raporlari/branches';
    const first = (await api(A).post('/report-shortcuts').send({ path: `${base}?from=${D}&to=${D}`, title: 'Ciro' }).expect(201)).body;
    const second = (await api(A).post('/report-shortcuts').send({ path: `${base}?period=month`, title: 'Bu ay ciro' }).expect(201)).body;
    const edit = (id: string, body: object, who: Parameters<typeof api>[0] = A) => api(who).patch(`/report-shortcuts/${id}`).send(body);
    expect((await edit(first.id, { path: `${base}?period=week`, title: ' Haftalık ciro ' }).expect(200)).body).toMatchObject({ id: first.id, path: `${base}?period=week`, title: 'Haftalık ciro' });
    expect((await api(A).get('/report-shortcuts').expect(200)).body.map((s: { id: string }) => s.id)).toEqual([first.id, second.id]);
    const clash = await edit(first.id, { path: `${base}?period=month`, title: 'Haftalık ciro' }).expect(409);
    expect(clash.body.message).toBe('Bu görünüm zaten "Bu ay ciro" adıyla kayıtlı.');
    await edit(first.id, { path: 'https://kotu.example/panel', title: 'X' }).expect(400);
    await edit(first.id, { path: base, title: '  ' }).expect(400);
    await edit(first.id, { path: base, title: 'X' }, { token: staffToken }).expect(404);
    await api(B, B).patch(`/report-shortcuts/${first.id}`).send({ path: base, title: 'X' }).expect(404);
    for (const s of [first, second]) await api(A).delete(`/report-shortcuts/${s.id}`).expect(204);
  });

  describe('u-rapor-satis: eşikler, ortalama tabanı, şube değişimi, abonelik uyarıları', () => {
    const settings = (body: object, who: { token: string } = A) => api(who).put('/sales-report-settings').send({ paymentFees: [], ...body });

    it('eşik ayarı: okuma satış görme, yazma satış yönetimi ister; doğrulanır, işlem geçmişine yazılır; hesaplar karışmaz', async () => {
      expect((await api(A).get('/sales-report-settings').expect(200)).body).toMatchObject({ paymentFees: [], discountStaffPercent: null, staffHourMin: null, canManage: true });
      expect((await api({ token: mgrToken }).get('/sales-report-settings').expect(200)).body.canManage).toBe(false);
      await settings({ staffHourMin: 20_000 }, { token: mgrToken }).expect(403);
      await settings({ paymentFees: [{ label: 'Kart', percent: 25 }] }).expect(400);
      await settings({ paymentFees: [{ label: 'Kart', percent: 1.234 }] }).expect(400);
      await settings({ paymentFees: [{ label: 'Kart', percent: 2 }, { label: ' kart ', percent: 3 }] }).expect(400);
      await settings({ treatFactor: 0.5 }).expect(400);
      await settings({ discountStaffAmount: 1.5 }).expect(400);
      const saved = (await settings({ paymentFees: [{ label: 'Kart', percent: 1.75 }], staffHourMin: 20_000, treatFactor: 10 }).expect(200)).body;
      expect(saved).toMatchObject({ paymentFees: [{ label: 'Kart', percent: 1.75 }], staffHourMin: 20_000, treatFactor: 10, updatedByName: expect.any(String) });
      expect((await api(B, B).get('/sales-report-settings').expect(200)).body.paymentFees).toEqual([]);
      const logs = await db.query(`SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'sales.report_thresholds_set'`, [A.accountId]);
      expect(logs.rows).toHaveLength(1);
      expect(logs.rows[0].meta.after).toMatchObject({ staffHourMin: 20_000 });
    });

    it('olağandışı ikram varsayılanı ve personel-saat alt eşiği ayardan gelir; süzgeç ayarı ezer', async () => {
      expect((await report('unusual-treats')).rows).toHaveLength(0); // ayar: 10 kat
      expect((await report('unusual-treats', { factor: 2 })).rows).toHaveLength(1);
      const hours = await report('staff-hours');
      const owner = hours.rows.find((x: any) => x.staff === 'Hesap Sahibi');
      expect(owner.alert).toContain('eşik 200');
      expect(hours.columns.map((c: any) => c.key)).toContain('alert');
      expect(card(hours, 'below')).toBe(1);
      await settings({ treatFactor: null, staffHourMin: null }).expect(200);
      expect((await report('unusual-treats')).rows).toHaveLength(1);
      expect((await report('staff-hours')).columns.map((c: any) => c.key)).not.toContain('alert');
    });

    it('şube satış adetlerinde aynı uzunluktaki önceki dönemle şube başına değişim', async () => {
      const prev = dayOf(-5);
      await push(await keyFor(kadikoyId))
        .send({ sales: [{ externalId: 'KP1', receiptNo: '9101', soldAt: ist(prev, '10:00'), total: 200, items: [{ name: 'Latte', quantity: 2, unitPrice: 100, category: 'Kahve' }], payments: [{ method: 'Nakit', amount: 200 }] }] })
        .expect(200);
      const r = await report('branch-sell-counts');
      const sec = r.sections[0];
      expect(sec.title).toContain(dayOf(-5));
      expect(sec.rows.find((x: any) => x.branch === 'Kadıköy')).toMatchObject({ current: 5, previous: 2, diff: 3, change: 150 });
      expect(sec.rows.find((x: any) => x.branch === 'Merkez')).toMatchObject({ previous: 0, change: null });
      const m = await report('branch-sell-counts', {}, { token: mgrToken });
      expect(m.sections[0].rows.map((x: any) => x.branch)).toEqual(['Kadıköy']);
    });

    it('şube gelir raporu hangi ortalama yönteminin kullanıldığını söyler; ayar açıkken cari fiş ortalamadan çıkar', async () => {
      expect((await report('branches')).basis).toBe('Ortalama hesap: bütün tamamlanmış satış fişleri');
      // Ayar kapalıyken tek ortalama sütunu, hariç listesi yok.
      expect((await report('branches')).columns.map((x: any) => x.key)).not.toContain('avgBasketAll');
      expect((await report('branches')).averageExcluded).toBeUndefined();
      await db.query(`UPDATE sale_payments SET method = 'ACCOUNT' WHERE sale_id IN (SELECT id FROM sales WHERE account_id = $1 AND external_id = 'N4')`, [A.accountId]);
      const layer = await db.query(`SELECT 1 FROM pos_settings WHERE business_id = $1`, [A.businessId]);
      if (layer.rowCount) await db.query(`UPDATE pos_settings SET settings = settings || '{"averageExcludesAccountAndTreat": true}'::jsonb WHERE business_id = $1`, [A.businessId]);
      else await db.query(`INSERT INTO pos_settings (id, account_id, business_id, settings, updated_at) VALUES (gen_random_uuid(), $1, $2, '{"averageExcludesAccountAndTreat": true}'::jsonb, now())`, [A.accountId, A.businessId]);
      const r = await report('branches');
      expect(r.basis).toContain('cariye yazılan ve tamamı ikram fişler hariç');
      // Merkez: N1 400 + N2 200 + N3 300 = 900 TL / 3 fiş (N4 cari).
      expect(r.rows.find((x: any) => x.branch === 'Merkez').avgBasket).toBe(30_000);
      // Kapatma turu (37): hariç tutulanlar dahil ortalama yan yana (N4 dahil 1.150 TL / 4 fiş) ve hariç tutulan türler.
      expect(r.columns.map((x: any) => x.key)).toEqual(expect.arrayContaining(['avgBasket', 'avgBasketAll']));
      expect(r.rows.find((x: any) => x.branch === 'Merkez').avgBasketAll).toBe(28_750);
      expect(r.averageExcluded).toEqual(['Cariye yazılan (veresiye) ödemesi olan fişler', 'Tamamı ikram (0 TL) fişler']);
      const csv = await api(A).get('/sales-reports/branches/export').query({ ...range, format: 'csv' }).expect(200);
      expect(csv.text).toContain('Ortalama hesap (bütün fişler)');
      expect(csv.text).toContain('Ortalamadan hariç: Cariye yazılan (veresiye) ödemesi olan fişler, Tamamı ikram (0 TL) fişler');
      await db.query(`UPDATE pos_settings SET settings = settings - 'averageExcludesAccountAndTreat' WHERE business_id = $1`, [A.businessId]);
      await db.query(`UPDATE sale_payments SET method = 'CASH' WHERE sale_id IN (SELECT id FROM sales WHERE account_id = $1 AND external_id = 'N4')`, [A.accountId]);
    });

    it('abonelikte grafik görsel eki ve eşik uyarıları bölümü', async () => {
      const cat = (await api(A).get('/report-subscriptions/catalog').expect(200)).body.sections.map((x: any) => x.key);
      expect(cat).toEqual(expect.arrayContaining(['chart', 'alerts']));
      const owner = (await api(A).get('/report-subscriptions/recipients').expect(200)).body.find((r: any) => r.email === A.email).id;
      const pv = (await api(A).post('/report-subscriptions/preview').send({ name: 'Uyarılı', sections: ['totals', 'chart', 'alerts'], frequency: 'DAILY', sendHour: 8, memberIds: [owner], emails: [] }).expect(200)).body;
      expect(pv.chart.filename).toMatch(/_grafik\.svg$/);
      expect(pv.chart.svg.startsWith('<svg')).toBe(true);
      expect(pv.html).toContain('Eşik uyarıları');
      expect(pv.text).toMatch(/uyarı yok/i);
      const plain = (await api(A).post('/report-subscriptions/preview').send({ name: 'Düz', sections: ['totals'], frequency: 'DAILY', sendHour: 8, memberIds: [owner], emails: [] }).expect(200)).body;
      expect(plain.chart).toBeNull();
    });
  });

  it('yeni tablolar satır düzeyinde yalıtılmıştır', async () => {
    for (const t of ['report_shortcuts', 'branch_royalty_rates', 'sales_report_settings']) {
      const r = await db.query(`SELECT relrowsecurity AS on, relforcerowsecurity AS forced FROM pg_class WHERE relname = $1`, [t]);
      expect(r.rows[0]).toEqual({ on: true, forced: true });
    }
  });
});
