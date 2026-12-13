/**
 * 37. aşama: fiş listesi süzgeçleri, şüpheli işlemler (iptal, kapandıktan
 * sonra iptal, iade, yüksek indirim), şube kuralları, bildirim, yönetici
 * incelemesi, indirim raporu, yetki kapsamı ve hesaplar arası ayrım.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const HOUR = 3_600_000;
/** Şu andan n saat önce (ISO, Z ile). */
const ago = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString();
const dayOf = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString().slice(0, 10);

interface Person {
  token: string;
  membershipId: string;
}

describe('fişler ve şüpheli işlemler', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let mgr: Person;
  let staff: Person;
  let merkezKey: string;
  let kadikoyKey: string;
  const ids: Record<string, string> = {};

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const push = (key: string, sales: object[]) => request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key}`).send({ sales });
  const sale = (id: string, soldAt: string, total: number, extra: object = {}) => ({ externalId: id, receiptNo: `F-${id}`, soldAt, total, ...extra });
  const range = `from=${dayOf(24 * 20)}&to=${dayOf(-24)}`;
  const alerts = async (p: { token: string }, extra = '', account = A) => (await api(p, account).get(`/sales-alerts?${range}${extra}`).expect(200)).body;
  const notes = async (p: { token: string }) =>
    (await api(p).get('/notifications?limit=100').expect(200)).body.items.filter((n: any) => n.kind === 'SALES_SUSPICIOUS');

  async function invite(roleName: string, units: object[], name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('fis'), roleId: role.id, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  async function remember() {
    const rows = await db.query('SELECT id, external_id FROM sales WHERE account_id = $1', [A.accountId]);
    for (const r of rows.rows) ids[r.external_id] = r.id;
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Fiş Kafe');
    B = await signup(app, 'Başka Hesap');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    mgr = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Merkez');
    staff = await invite('Personel', [{ branchId: A.branchId }], 'Personel Merkez');
    const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: 'Kasa bağlantısı', kind: 'API' }).expect(201);
    merkezKey = (await api(A).post(`/sales-sources/${src.body.id}/keys`).send({ branchId: A.branchId, name: 'Merkez kasa' }).expect(201)).body.key;
    kadikoyKey = (await api(A).post(`/sales-sources/${src.body.id}/keys`).send({ branchId: kadikoyId, name: 'Kadıköy kasa' }).expect(201)).body.key;
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  describe('kasadan gelen fişler', () => {
    it('iptal, iade ve yüksek indirim tek bildirimde toplanır; sıradan fişler bildirim üretmez', async () => {
      const res = await push(merkezKey, [
        sale('S1', ago(5), 100, { payments: [{ method: 'CASH', amount: 100 }], items: [{ name: 'Latte', quantity: 2, unitPrice: 50 }], staff: { id: '7', name: 'Ayşe Kasa' } }),
        sale('S2', ago(4), 50, { status: 'CANCELLED', staff: { id: '7', name: 'Ayşe Kasa' } }),
        sale('S3', ago(3), -20, { payments: [{ method: 'CASH', amount: 20 }] }),
        sale('S4', ago(2), 70, { discountTotal: 30, payments: [{ method: 'CARD', amount: 70 }], staff: { id: '8', name: 'Can Kasa' } }),
        sale('S5', ago(1), 95, { discountTotal: 5, payments: [{ method: 'CARD', amount: 95 }] }),
      ]).expect(200);
      expect(res.body).toEqual({ received: 5, created: 5, updated: 0 });
      await remember();

      for (const p of [A, mgr]) {
        const got = await notes(p);
        expect(got).toHaveLength(1);
        expect(got[0]).toMatchObject({ title: 'Merkez: 3 şüpheli işlem', entityType: 'BRANCH', entityId: A.branchId });
        expect(got[0].body).toBe('1 iptal, 1 iade, 1 yüksek indirim · toplam 100 TL');
        expect(got[0].link).toBe(`/panel/fisler?sekme=supheli&sube=${A.branchId}`);
      }
      expect(await notes(staff)).toHaveLength(0);
    });

    it('tamamlanmış fiş sonradan iptal edilince ayrıca haber verilir; aynı iptal yeniden gelince verilmez', async () => {
      const cancel = [sale('S1', ago(5), 100, { status: 'CANCELLED', staff: { id: '7', name: 'Ayşe Kasa' } })];
      expect((await push(merkezKey, cancel).expect(200)).body).toEqual({ received: 1, created: 0, updated: 1 });
      let got = await notes(A);
      expect(got).toHaveLength(2);
      const late = got.find((n: any) => n.entityType === 'SALE');
      expect(late).toMatchObject({ title: 'Merkez: kapanmış fiş sonradan iptal edildi', entityId: ids.S1, body: 'Fiş F-S1 · 100 TL · Ayşe Kasa' });
      expect(late.link).toBe(`/panel/fisler?sekme=supheli&sube=${A.branchId}&fis=${ids.S1}`);

      await push(merkezKey, cancel).expect(200);
      got = await notes(A);
      expect(got).toHaveLength(2);
      const row = await db.query('SELECT cancelled_after_close, status FROM sales WHERE id = $1', [ids.S1]);
      expect(row.rows[0]).toEqual({ cancelled_after_close: true, status: 'CANCELLED' });
    });

    it('iptal geri alınırsa işaret kalkar; yeniden iptal yine haber verir', async () => {
      await push(merkezKey, [sale('S6', ago(2), 40)]).expect(200);
      await push(merkezKey, [sale('S6', ago(2), 40, { status: 'CANCELLED' })]).expect(200);
      await push(merkezKey, [sale('S6', ago(2), 40)]).expect(200);
      await remember();
      let row = await db.query('SELECT cancelled_after_close, status, cancelled_at FROM sales WHERE id = $1', [ids.S6]);
      expect(row.rows[0]).toEqual({ cancelled_after_close: false, status: 'COMPLETED', cancelled_at: null });
      const before = (await notes(A)).length;
      await push(merkezKey, [sale('S6', ago(2), 40, { status: 'CANCELLED' })]).expect(200);
      expect(await notes(A)).toHaveLength(before + 1);
      row = await db.query('SELECT cancelled_after_close FROM sales WHERE id = $1', [ids.S6]);
      expect(row.rows[0].cancelled_after_close).toBe(true);
    });

    it('eski tarihli fişler listeye girer ama bildirim üretmez', async () => {
      const before = (await notes(A)).length;
      await push(merkezKey, [sale('OLD1', ago(24 * 5), 300, { status: 'CANCELLED' }), sale('OLD2', ago(24 * 6), -60)]).expect(200);
      expect(await notes(A)).toHaveLength(before);
      const list = await alerts(A);
      expect(list.rows.map((r: any) => r.externalId)).toEqual(expect.arrayContaining(['OLD1', 'OLD2']));
    });

    it('başka şubenin fişi yalnızca o şubeyi görenlere bildirilir', async () => {
      const mgrBefore = (await notes(mgr)).length;
      const ownerBefore = (await notes(A)).length;
      await push(kadikoyKey, [sale('K1', ago(1), 500, { status: 'CANCELLED' }), sale('K2', ago(1), 120)]).expect(200);
      await remember();
      expect(await notes(mgr)).toHaveLength(mgrBefore);
      const got = await notes(A);
      expect(got).toHaveLength(ownerBefore + 1);
      expect(got.some((n: any) => n.title === 'Kadıköy: fiş iptal edildi' && n.body === 'Fiş F-K1 · 500 TL')).toBe(true);
    });
  });

  describe('fiş listesi', () => {
    it('ödenen tutarı, personeli, şüpheli işlem türünü ve toplamları verir', async () => {
      const res = await api(A).get(`/sales?${range}&branchId=${A.branchId}`).expect(200);
      expect(res.body.total).toBe(8);
      const by = Object.fromEntries(res.body.rows.map((r: any) => [r.externalId, r]));
      expect(by.S5).toMatchObject({ receiptNo: 'F-S5', total: 9500, discountTotal: 500, paidTotal: 9500, flags: [], reviewStatus: null, cancelledAfterClose: false });
      expect(by.S4).toMatchObject({ paidTotal: 7000, flags: ['HIGH_DISCOUNT'], staffName: 'Can Kasa' });
      expect(by.S3).toMatchObject({ type: 'RETURN', total: 2000, flags: ['RETURN'] });
      expect(by.S2).toMatchObject({ status: 'CANCELLED', flags: ['CANCELLED'], paidTotal: null, staffName: 'Ayşe Kasa' });
      expect(by.S1).toMatchObject({ status: 'CANCELLED', flags: ['CANCELLED_AFTER_CLOSE'], cancelledAfterClose: true });
      // 57. aşama: toplamlara kişi sayısı da eklendi (bu fişlerde kişi sayısı girilmedi).
      expect(res.body.sums).toEqual({ total: 10000 + 5000 + 2000 + 7000 + 9500 + 4000 + 30000 + 6000, discountTotal: 3500, guests: 0 });
    });

    it('türe, fiş numarasına, ödeme tipine göre süzer', async () => {
      const q = async (extra: string) => (await api(A).get(`/sales?${range}&branchId=${A.branchId}${extra}`).expect(200)).body;
      expect((await q('&kind=DISCOUNTED')).rows.map((r: any) => r.externalId).sort()).toEqual(['S4', 'S5']);
      expect((await q('&kind=SALE')).rows.map((r: any) => r.externalId).sort()).toEqual(['S4', 'S5']);
      expect((await q('&kind=RETURN')).rows.map((r: any) => r.externalId).sort()).toEqual(['OLD2', 'S3']);
      expect((await q('&kind=CANCELLED')).total).toBe(4);
      expect((await q('&q=f-s4')).rows.map((r: any) => r.externalId)).toEqual(['S4']);
      expect((await q('&q=OLD')).total).toBe(2);
      expect((await q('&method=CARD')).rows.map((r: any) => r.externalId).sort()).toEqual(['S4', 'S5']);
      expect((await q('&method=MEAL_CARD')).total).toBe(0);
      await api(A).get(`/sales?${range}&kind=HEPSI`).expect(400);
    });

    it('fiş ayrıntısı kaynağı, indirim oranını ve inceleme hakkını söyler', async () => {
      const res = await api(A).get(`/sales/${ids.S4}`).expect(200);
      expect(res.body).toMatchObject({
        receiptNo: 'F-S4',
        branchName: 'Merkez',
        sourceName: 'Kasa bağlantısı',
        sourceKind: 'API',
        total: 7000,
        discountTotal: 3000,
        discountPct: 30,
        paidTotal: 7000,
        staffName: 'Can Kasa',
        flags: ['HIGH_DISCOUNT'],
        canReview: true,
        review: null,
      });
      const plain = await api(A).get(`/sales/${ids.S5}`).expect(200);
      expect(plain.body).toMatchObject({ flags: [], canReview: false, discountPct: 5 });
    });
  });

  describe('şüpheli işlemler', () => {
    it('liste, tür süzgeçleri ve özet', async () => {
      const all = await alerts(A, `&branchId=${A.branchId}`);
      expect(all.total).toBe(7);
      expect(all.rows.map((r: any) => r.externalId).sort()).toEqual(['OLD1', 'OLD2', 'S1', 'S2', 'S3', 'S4', 'S6']);
      const s4 = all.rows.find((r: any) => r.externalId === 'S4');
      expect(s4).toMatchObject({ kind: 'HIGH_DISCOUNT', kindLabel: 'Yüksek indirim', discountPct: 30, staffName: 'Can Kasa', review: null });
      expect((await alerts(A, `&branchId=${A.branchId}&kind=CANCELLED`)).total).toBe(4);
      expect((await alerts(A, `&branchId=${A.branchId}&kind=CANCELLED_AFTER_CLOSE`)).rows.map((r: any) => r.externalId).sort()).toEqual(['S1', 'S6']);
      expect((await alerts(A, `&branchId=${A.branchId}&kind=RETURN`)).total).toBe(2);
      expect((await alerts(A, `&branchId=${A.branchId}&kind=HIGH_DISCOUNT`)).total).toBe(1);
      const page = await alerts(A, `&branchId=${A.branchId}&limit=2&offset=2`);
      expect(page.total).toBe(7);
      expect(page.rows).toHaveLength(2);

      const sum = (await api(A).get(`/sales-alerts/summary?${range}`).expect(200)).body;
      expect(sum.totals).toMatchObject({
        total: 8,
        cancelledCount: 5,
        cancelledTotal: 10000 + 5000 + 4000 + 30000 + 50000,
        lateCancelledCount: 2,
        returnCount: 2,
        returnTotal: 8000,
        discountCount: 1,
        discountTotal: 3000,
        pending: 8,
        ok: 0,
        issue: 0,
      });
      expect(sum.branches.map((b: any) => [b.branchName, b.total])).toEqual([
        ['Merkez', 7],
        ['Kadıköy', 1],
      ]);
      const ayse = sum.staff.find((s: any) => s.name === 'Ayşe Kasa');
      expect(ayse).toMatchObject({ membershipId: null, total: 2, cancelledCount: 2 });
    });

    it('şube müdürü yalnızca kendi şubesini görür; personel göremez; başka hesap göremez', async () => {
      const mine = await alerts(mgr);
      expect(mine.total).toBe(7);
      expect(mine.rows.every((r: any) => r.branchName === 'Merkez')).toBe(true);
      await api(mgr).get(`/sales-alerts?${range}&branchId=${kadikoyId}`).expect(403);
      await api(staff).get(`/sales-alerts?${range}`).expect(403);
      await api(staff).get(`/sales-alerts/summary?${range}`).expect(403);
      await api(staff).get(`/sales-alerts/discounts?${range}`).expect(403);
      await api(staff).get('/sales-alerts/settings').expect(403);
      expect((await alerts(B, '', B)).total).toBe(0);
      await api(B, B).get(`/sales-alerts?${range}&branchId=${A.branchId}`).expect(404);
      await api(B, B).put(`/sales-alerts/${ids.S2}/review`).send({ status: 'OK' }).expect(404);
    });
  });

  describe('inceleme', () => {
    it('sorun yok ve sorunlu işaretlenir; sorunluda not zorunludur', async () => {
      const ok = await api(mgr).put(`/sales-alerts/${ids.S2}/review`).send({ status: 'OK' }).expect(200);
      expect(ok.body.review).toMatchObject({ status: 'OK', note: null, reviewerName: 'Müdür Merkez' });
      await api(mgr).put(`/sales-alerts/${ids.S4}/review`).send({ status: 'ISSUE' }).expect(400);
      await api(mgr).put(`/sales-alerts/${ids.S4}/review`).send({ status: 'ISSUE', note: '   ' }).expect(400);
      await api(mgr).put(`/sales-alerts/${ids.S4}/review`).send({ status: 'BELKI' }).expect(400);
      const issue = await api(mgr).put(`/sales-alerts/${ids.S4}/review`).send({ status: 'ISSUE', note: 'İndirim yetkisi yoktu.' }).expect(200);
      expect(issue.body.review).toMatchObject({ status: 'ISSUE', note: 'İndirim yetkisi yoktu.' });

      expect((await alerts(A, `&branchId=${A.branchId}&review=PENDING`)).total).toBe(5);
      expect((await alerts(A, `&branchId=${A.branchId}&review=OK`)).rows.map((r: any) => r.externalId)).toEqual(['S2']);
      const bad = await alerts(A, `&branchId=${A.branchId}&review=ISSUE`);
      expect(bad.rows[0]).toMatchObject({ externalId: 'S4', review: { status: 'ISSUE', note: 'İndirim yetkisi yoktu.', reviewerName: 'Müdür Merkez' } });
      const sum = (await api(A).get(`/sales-alerts/summary?${range}&branchId=${A.branchId}`).expect(200)).body;
      expect(sum.totals).toMatchObject({ pending: 5, ok: 1, issue: 1 });
      const detail = await api(A).get(`/sales/${ids.S4}`).expect(200);
      expect(detail.body.review).toMatchObject({ status: 'ISSUE', reviewerName: 'Müdür Merkez' });
      const list = await api(A).get(`/sales?${range}&q=F-S4`).expect(200);
      expect(list.body.rows[0].reviewStatus).toBe('ISSUE');
    });

    it('inceleme değiştirilir, geri alınır ve işlem kaydına düşer', async () => {
      await api(A).put(`/sales-alerts/${ids.S2}/review`).send({ status: 'ISSUE', note: 'Yeniden bakıldı.' }).expect(200);
      const rows = await db.query('SELECT status, reviewer_name FROM sale_reviews WHERE sale_id = $1', [ids.S2]);
      expect(rows.rows).toEqual([{ status: 'ISSUE', reviewer_name: 'Hesap Sahibi' }]);
      expect((await api(A).delete(`/sales-alerts/${ids.S2}/review`).expect(200)).body).toEqual({ saleId: ids.S2, review: null });
      expect((await db.query('SELECT 1 FROM sale_reviews WHERE sale_id = $1', [ids.S2])).rowCount).toBe(0);
      const log = await db.query(`SELECT action FROM audit_logs WHERE account_id = $1 AND entity_id = $2 ORDER BY created_at`, [A.accountId, ids.S2]);
      expect(log.rows.map((r) => r.action)).toEqual(['sales.reviewed', 'sales.reviewed', 'sales.review_cleared']);
    });

    it('şüpheli olmayan fiş incelenmez; kişi kendi fişini inceleyemez; kapsam dışı fiş incelenmez', async () => {
      await api(A).put(`/sales-alerts/${ids.S5}/review`).send({ status: 'OK' }).expect(400);
      await api(mgr).put(`/sales-alerts/${ids.K1}/review`).send({ status: 'OK' }).expect(403);
      await api(staff).put(`/sales-alerts/${ids.S3}/review`).send({ status: 'OK' }).expect(403);
      await db.query('UPDATE sales SET staff_membership_id = $1 WHERE id = $2', [mgr.membershipId, ids.S3]);
      const res = await api(mgr).put(`/sales-alerts/${ids.S3}/review`).send({ status: 'OK' }).expect(403);
      expect(res.body.message).toMatch(/Kendi fişinizi/);
      expect((await api(mgr).get(`/sales/${ids.S3}`).expect(200)).body).toMatchObject({ canReview: false, staffName: 'Müdür Merkez' });
      await api(A).put(`/sales-alerts/${ids.S3}/review`).send({ status: 'OK' }).expect(200);
      const mine = await alerts(A, `&staffId=${mgr.membershipId}`);
      expect(mine.rows.map((r: any) => r.externalId)).toEqual(['S3']);
      expect(mine.rows[0]).toMatchObject({ staffName: 'Müdür Merkez', staffMembershipId: mgr.membershipId });
    });
  });

  describe('indirim raporu', () => {
    it('toplam, oran dilimleri, kişi ve gün kırılımı', async () => {
      const res = (await api(A).get(`/sales-alerts/discounts?${range}&branchId=${A.branchId}`).expect(200)).body;
      expect(res.totals).toMatchObject({ receipts: 2, gross: 16500, discountedReceipts: 2, discountTotal: 3500, discountRate: 17.5, avgDiscountPct: 17.5, discountedShare: 100, highCount: 1 });
      expect(res.bands.map((b: any) => [b.label, b.receipts, b.discountTotal])).toEqual([
        ['%10 altı', 1, 500],
        ['%10 – %20', 0, 0],
        ['%20 – %50', 1, 3000],
        ['%50 ve üzeri', 0, 0],
      ]);
      expect(res.staff[0]).toMatchObject({ name: 'Can Kasa', receipts: 1, discountTotal: 3000, avgPct: 30, share: 85.7 });
      expect(res.staff[1]).toMatchObject({ name: null, receipts: 1, discountTotal: 500 });
      expect(res.branches).toEqual([expect.objectContaining({ branchName: 'Merkez', discountTotal: 3500 })]);
      expect(res.days.reduce((a: number, d: any) => a + d.discountTotal, 0)).toBe(3500);
    });

    it('CSV indirilir ve işlem kaydına düşer', async () => {
      const csv = await api(A).get(`/sales-alerts/export?${range}&branchId=${A.branchId}&table=suspicious&kind=HIGH_DISCOUNT`).expect(200);
      expect(csv.headers['content-type']).toContain('text/csv');
      expect(csv.headers['content-disposition']).toContain('fisler-suspicious-');
      expect(csv.text).toContain('Tarih;Şube;Fiş;Tür;Tutar (TL);İndirim (TL);İndirim (%);Personel;İnceleme;İnceleyen;Not');
      expect(csv.text).toContain(';Merkez;F-S4;Yüksek indirim;70;30;30;Can Kasa;Sorunlu;Müdür Merkez;İndirim yetkisi yoktu.');
      const staffCsv = await api(A).get(`/sales-alerts/export?${range}&branchId=${A.branchId}&table=discount-staff`).expect(200);
      expect(staffCsv.text).toContain('Can Kasa;1;30;30;85,7');
      await api(A).get(`/sales-alerts/export?${range}&table=discount-days`).expect(200);
      await api(A).get(`/sales-alerts/export?${range}&table=yok`).expect(400);
      await api(staff).get(`/sales-alerts/export?${range}&table=suspicious`).expect(403);
      const log = await db.query(`SELECT entity_id FROM audit_logs WHERE account_id = $1 AND action = 'report.exported' AND entity_id LIKE 'sales-alerts-%' ORDER BY created_at`, [A.accountId]);
      expect(log.rows.map((r) => r.entity_id)).toEqual(['sales-alerts-suspicious', 'sales-alerts-discount-staff', 'sales-alerts-discount-days']);
    });
  });

  describe('şube kuralları', () => {
    it('varsayılanlar görünür; müdür göremez değil ama değiştiremez', async () => {
      const res = (await api(A).get('/sales-alerts/settings').expect(200)).body;
      expect(res.defaults).toMatchObject({ notifyEnabled: true, discountMinPct: 20, cancelMinTotal: 0 });
      expect(res.branches.map((b: any) => [b.branchName, b.custom, b.canManage])).toEqual([
        ['Kadıköy', false, true],
        ['Merkez', false, true],
      ]);
      const mine = (await api(mgr).get('/sales-alerts/settings').expect(200)).body;
      expect(mine.branches.map((b: any) => [b.branchName, b.canManage])).toEqual([['Merkez', false]]);
      await api(mgr).put(`/sales-alerts/settings/${A.branchId}`).send({ discountMinPct: 50 }).expect(403);
      await api(B, B).put(`/sales-alerts/settings/${A.branchId}`).send({ discountMinPct: 50 }).expect(404);
    });

    it('kural değişince liste de değişir; geçersiz değer reddedilir', async () => {
      await api(A).put(`/sales-alerts/settings/${A.branchId}`).send({ discountMinPct: 0 }).expect(400);
      await api(A).put(`/sales-alerts/settings/${A.branchId}`).send({ discountMinPct: 101 }).expect(400);
      await api(A).put(`/sales-alerts/settings/${A.branchId}`).send({ cancelMinTotal: -1 }).expect(400);
      const set = await api(A).put(`/sales-alerts/settings/${A.branchId}`).send({ discountMinPct: 50, cancelMinTotal: 75, returnEnabled: false }).expect(200);
      expect(set.body).toMatchObject({ custom: true, rules: { discountMinPct: 50, cancelMinTotal: 7500, returnEnabled: false, cancelEnabled: true, notifyEnabled: true } });
      const list = await alerts(A, `&branchId=${A.branchId}`);
      expect(list.rows.map((r: any) => r.externalId).sort()).toEqual(['OLD1', 'S1']);
      // Kadıköy kendi (varsayılan) kurallarında kalır.
      expect((await alerts(A, `&branchId=${kadikoyId}`)).total).toBe(1);
      expect((await api(A).get(`/sales/${ids.S4}`).expect(200)).body).toMatchObject({ flags: [], canReview: false });
      const st = (await api(A).get('/sales-alerts/settings').expect(200)).body.branches.find((b: any) => b.branchId === A.branchId);
      expect(st).toMatchObject({ custom: true, rules: { discountMinPct: 50, cancelMinTotal: 7500 } });
    });

    it('bildirim kapatılınca şüpheli işlem haber verilmez; eşik altı iptal sayılmaz', async () => {
      const before = (await notes(A)).length;
      await push(merkezKey, [sale('S7', ago(1), 60, { status: 'CANCELLED' })]).expect(200);
      expect(await notes(A)).toHaveLength(before);
      await push(merkezKey, [sale('S8', ago(1), 90, { status: 'CANCELLED' })]).expect(200);
      expect(await notes(A)).toHaveLength(before + 1);
      await api(A).put(`/sales-alerts/settings/${A.branchId}`).send({ notifyEnabled: false }).expect(200);
      await push(merkezKey, [sale('S9', ago(1), 900, { status: 'CANCELLED' })]).expect(200);
      expect(await notes(A)).toHaveLength(before + 1);
      expect((await alerts(A, `&branchId=${A.branchId}`)).rows.map((r: any) => r.externalId)).toContain('S9');
    });

    it('varsayılana dönülür ve işlem kaydına düşer', async () => {
      const res = await api(A).delete(`/sales-alerts/settings/${A.branchId}`).expect(200);
      expect(res.body).toMatchObject({ custom: false, rules: { discountMinPct: 20, cancelMinTotal: 0, returnEnabled: true, notifyEnabled: true } });
      expect((await alerts(A, `&branchId=${A.branchId}`)).total).toBe(10);
      const log = await db.query(`SELECT action FROM audit_logs WHERE account_id = $1 AND action LIKE 'sales.alert_settings%' ORDER BY created_at`, [A.accountId]);
      expect(log.rows.map((r) => r.action)).toEqual(['sales.alert_settings_set', 'sales.alert_settings_set', 'sales.alert_settings_reset']);
    });
  });

  describe('kişi tercihi, modül ve hesap ayrımı', () => {
    it('satış bildirimlerini kapatan kişiye şüpheli işlem bildirimi gitmez', async () => {
      const prefs = (await api(mgr).get('/notifications/preferences').expect(200)).body;
      const sales = prefs.categories.find((c: any) => c.code === 'SALES');
      expect(sales).toBeTruthy();
      await api(mgr)
        .put('/notifications/preferences')
        .send({ categories: [{ code: 'SALES', inApp: false, push: false }] })
        .expect(200);
      const mgrBefore = (await notes(mgr)).length;
      const ownerBefore = (await notes(A)).length;
      await push(merkezKey, [sale('S10', ago(1), 10, { status: 'CANCELLED' })]).expect(200);
      expect(await notes(mgr)).toHaveLength(mgrBefore);
      expect(await notes(A)).toHaveLength(ownerBefore + 1);
    });

    it('satış modülü kapalıyken uçlar kapalıdır', async () => {
      await api(A).put('/modules/SALES').send({ enabled: false }).expect(200);
      for (const path of [`/sales-alerts?${range}`, `/sales-alerts/summary?${range}`, `/sales-alerts/discounts?${range}`, '/sales-alerts/settings']) {
        const res = await api(A).get(path).expect(403);
        expect(res.body.code).toBe('MODULE_DISABLED');
      }
      expect((await api(A).put(`/sales-alerts/${ids.S2}/review`).send({ status: 'OK' }).expect(403)).body.code).toBe('MODULE_DISABLED');
      await api(A).put('/modules/SALES').send({ enabled: true }).expect(200);
    });

    it('uygulama rolü veritabanında başka hesabın kural ve inceleme satırlarını okuyamaz', async () => {
      await api(A).put(`/sales-alerts/settings/${kadikoyId}`).send({ discountMinPct: 35 }).expect(200);
      await api(A).put(`/sales-alerts/${ids.K1}/review`).send({ status: 'OK' }).expect(200);
      const appDb = new Client({ connectionString: testEnv().appUrl });
      await appDb.connect();
      try {
        await appDb.query('BEGIN');
        await appDb.query(`SELECT set_config('app.account_id', $1, true)`, [B.accountId]);
        expect((await appDb.query('SELECT 1 FROM sale_alert_settings')).rowCount).toBe(0);
        expect((await appDb.query('SELECT 1 FROM sale_reviews')).rowCount).toBe(0);
        await appDb.query('ROLLBACK');
        await appDb.query('BEGIN');
        await appDb.query(`SELECT set_config('app.account_id', $1, true)`, [A.accountId]);
        expect((await appDb.query('SELECT 1 FROM sale_alert_settings')).rowCount).toBe(1);
        expect((await appDb.query('SELECT 1 FROM sale_reviews')).rowCount).toBeGreaterThan(0);
        await appDb.query('ROLLBACK');
      } finally {
        await appDb.end();
      }
    });

    it('hesap verisi dışa aktarımında kurallar ve incelemeler yer alır', async () => {
      const res = await api(A).get('/account/export').expect(200);
      expect(res.body.saleAlertSettings).toHaveLength(1);
      expect(res.body.saleReviews.length).toBeGreaterThan(0);
    });
  });
});
