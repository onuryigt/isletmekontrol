/**
 * 57. aşama (Cila 5): günlük özette fire maliyeti, fiş listesinde masa / kişi /
 * açılış-kapanış sütunları ve dışa aktarma, "Günler yan yana" kategori ve ürün
 * satırları, masasız satışlar, personel ürün süzgeci, sabit gider ayrıntısı ve
 * modül kategorileri. Hesap yalıtımı ve şube kapsamı da sınanır.
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, uniqueEmail } from './helpers';

const DAY = 86_400_000;
const istDay = (offset: number) => new Date(Date.now() + 3 * 3_600_000 - offset * DAY).toISOString().slice(0, 10);
const ist = (day: string, time: string) => `${day}T${time}:00+03:00`;

describe('57. aşama: cila 5', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let kmgr: { token: string };

  const D0 = istDay(0);
  const D1 = istDay(1);
  const D2 = istDay(2);

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);

  async function invite(roleName: string, units: object[], name: string) {
    const roles = await api(A).get('/roles').expect(200);
    const roleId = roles.body.find((r: any) => r.name === roleName).id;
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('cila5'), roleId, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken as string };
  }

  async function keyFor(branchId: string) {
    const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: `Kasa ${branchId.slice(0, 4)}`, kind: 'API' }).expect(201);
    return (await api(A).post(`/sales-sources/${src.body.id}/keys`).send({ branchId, name: 'Kasa' }).expect(201)).body.key as string;
  }
  const push = (key: string, sales: object[]) => request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key}`).send({ sales }).expect(200);

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Cila Kafe');
    B = await signup(app, 'Öteki Kafe');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    kmgr = await invite('Şube Müdürü', [{ branchId: kadikoyId }], 'Müdür Kadıköy');

    const merkez = await keyFor(A.branchId);
    const kadikoy = await keyFor(kadikoyId);
    await push(merkez, [
      {
        externalId: 'M1', receiptNo: '3001', soldAt: ist(D2, '12:40'), openedAt: ist(D2, '11:50'), closedAt: ist(D2, '12:40'), total: 260, table: 'B4', tableSection: 'Bahçe', guestCount: 3, channel: 'Salon',
        staff: { id: 'G1', name: 'Ali Garson' },
        items: [
          { name: 'Latte', quantity: 2, unitPrice: 80, category: 'Kahve' },
          { name: 'Cheesecake', quantity: 1, unitPrice: 100, category: 'Tatlı' },
        ],
        payments: [{ method: 'Nakit', amount: 260 }],
      },
      {
        externalId: 'M2', receiptNo: '3002', soldAt: ist(D2, '19:00'), total: 150, orderType: 'DELIVERY', channel: 'Paket',
        staff: { id: 'G2', name: 'Veli Garson' },
        items: [{ name: 'Pizza', quantity: 1, unitPrice: 150, category: 'Yemek' }],
        payments: [{ method: 'Kredi Kartı', amount: 150 }],
      },
      {
        externalId: 'M3', receiptNo: '3003', soldAt: ist(D1, '09:30'), total: 70, orderType: 'TAKEAWAY', channel: 'Tezgah',
        staff: { id: 'G1', name: 'Ali Garson' },
        items: [{ name: 'Latte', quantity: 1, unitPrice: 70, category: 'Kahve' }],
        payments: [{ method: 'Nakit', amount: 70 }],
      },
      {
        externalId: 'M4', receiptNo: '3004', soldAt: ist(D1, '13:30'), openedAt: ist(D1, '12:00'), closedAt: ist(D1, '13:30'), total: 400, table: 'A1', tableSection: 'Salon', guestCount: 5, channel: 'Salon',
        staff: { id: 'G2', name: 'Veli Garson' },
        items: [
          { name: 'Latte', quantity: 3, unitPrice: 80, category: 'Kahve' },
          { name: 'Cheesecake', quantity: 1, unitPrice: 160, category: 'Tatlı' },
        ],
        payments: [{ method: 'Kredi Kartı', amount: 400 }],
      },
    ]);
    await push(kadikoy, [
      { externalId: 'K1', receiptNo: '9101', soldAt: ist(D1, '10:00'), total: 90, channel: 'Paket', orderType: 'DELIVERY', items: [{ name: 'Tost', quantity: 1, unitPrice: 90, category: 'Yemek' }], payments: [{ method: 'Nakit', amount: 90 }] },
    ]);
  });
  afterAll(async () => {
    await app.close();
  });

  // -------------------------------------------------------------------------
  describe('fiş listesi', () => {
    const range = { from: D2, to: D1 };

    it('masa, bölüm, kişi, satış türü, açılış-kapanış ve açık kalma süresi gelir', async () => {
      const list = (await api(A).get('/sales').query({ ...range, branchId: A.branchId }).expect(200)).body;
      expect(list.total).toBe(4);
      expect(list.sums.guests).toBe(8);
      expect(list.sort).toEqual({ by: 'soldAt', dir: 'desc' });
      const m1 = list.rows.find((r: any) => r.receiptNo === '3001');
      expect(m1).toMatchObject({ tableName: 'B4', tableSection: 'Bahçe', guestCount: 3, channel: 'Salon', openMinutes: 50 });
      expect(new Date(m1.openedAt).toISOString()).toBe(new Date(ist(D2, '11:50')).toISOString());
      const m2 = list.rows.find((r: any) => r.receiptNo === '3002');
      // Kapanış gelmemişse satış anı kapanış sayılır; açılış yoksa süre yok.
      expect(m2).toMatchObject({ tableName: null, orderType: 'DELIVERY', openedAt: null, openMinutes: null });
      expect(new Date(m2.closedAt).toISOString()).toBe(new Date(ist(D2, '19:00')).toISOString());
    });

    it('sıralama: kişi sayısına, masaya ve tutara göre; boşlar sonda kalır', async () => {
      const byGuests = (await api(A).get('/sales').query({ ...range, branchId: A.branchId, sort: 'guests', dir: 'desc' }).expect(200)).body;
      expect(byGuests.rows.map((r: any) => r.receiptNo)).toEqual(['3004', '3001', '3003', '3002']);
      const asc = (await api(A).get('/sales').query({ ...range, branchId: A.branchId, sort: 'guests', dir: 'asc' }).expect(200)).body;
      expect(asc.rows.slice(0, 2).map((r: any) => r.receiptNo)).toEqual(['3001', '3004']);
      expect(asc.sort).toEqual({ by: 'guests', dir: 'asc' });
      const byTable = (await api(A).get('/sales').query({ ...range, branchId: A.branchId, sort: 'table', dir: 'asc' }).expect(200)).body;
      expect(byTable.rows.slice(0, 2).map((r: any) => r.tableName)).toEqual(['A1', 'B4']);
      const byTotal = (await api(A).get('/sales').query({ ...range, branchId: A.branchId, sort: 'total', dir: 'asc' }).expect(200)).body;
      expect(byTotal.rows.map((r: any) => r.total)).toEqual([7000, 15000, 26000, 40000]);
      await api(A).get('/sales').query({ ...range, sort: 'hesap' }).expect(400);
      await api(A).get('/sales').query({ ...range, dir: 'yukari' }).expect(400);
    });

    it('CSV ve Excel dışa aktarma süzgeç ve sıralamayı izler; denetim kaydı düşer', async () => {
      const csv = await api(A).get('/sales/receipts/export').query({ ...range, branchId: A.branchId, sort: 'guests', dir: 'desc' }).expect(200);
      expect(csv.headers['content-type']).toContain('text/csv');
      expect(csv.headers['content-disposition']).toContain(`fisler-${D2}_${D1}.csv`);
      const text = csv.text.replace(/^﻿/, '');
      const lines = text.trim().split(/\r?\n/);
      expect(lines[0]).toContain('Masa');
      expect(lines[0]).toContain('Kişi');
      expect(lines[0]).toContain('Açılış');
      expect(lines[0]).toContain('Kapanış');
      expect(lines).toHaveLength(5);
      expect(lines[1]).toContain('3004');
      expect(lines[1]).toContain('Salon / A1');
      expect(lines[1]).toContain(`${D1} 12:00`);
      const xlsx = await api(A).get('/sales/receipts/export').query({ ...range, format: 'xlsx' }).buffer(true).parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      }).expect(200);
      expect(xlsx.headers['content-type']).toContain('spreadsheetml');
      expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe('PK');
      const logs = (await api(A).get('/account/audit-logs').query({ action: 'report.exported', limit: 50 }).expect(200)).body.items;
      expect(logs.filter((l: any) => l.entityId === 'sales-receipts').length).toBe(2);
      await api(A).get('/sales/receipts/export').query({ ...range, format: 'pdf' }).expect(400);
    });

    it('şube müdürü yalnızca kendi şubesini dışa aktarır; başka hesap hiçbir fişi görmez', async () => {
      const csv = await api(kmgr).get('/sales/receipts/export').query(range).expect(200);
      const lines = csv.text.replace(/^﻿/, '').trim().split(/\r?\n/);
      expect(lines).toHaveLength(2);
      expect(lines[1]).toContain('9101');
      await api(kmgr).get('/sales/receipts/export').query({ ...range, branchId: A.branchId }).expect(403);
      const other = await api(B, B).get('/sales/receipts/export').query(range).expect(200);
      expect(other.text.replace(/^﻿/, '').trim().split(/\r?\n/)).toHaveLength(1);
      expect((await api(B, B).get('/sales').query(range).expect(200)).body.total).toBe(0);
    });
  });

  // -------------------------------------------------------------------------
  describe('satış raporları', () => {
    const report = async (slug: string, query: Record<string, unknown>, who: { token: string } = A, account = A) =>
      (await api(who, account).get(`/sales-reports/${slug}`).query(query).expect(200)).body;

    it('Günler yan yana: kategori ve ürün satırları, adet ölçüsüyle de', async () => {
      const days = `${D2},${D1}`;
      const cat = await report('days-side', { days, groupBy: 'category', branchId: A.branchId });
      const kahve = cat.rows.find((r: any) => r.section === 'Kategori' && r.label === 'Kahve');
      expect(kahve).toMatchObject({ [`d_${D2}`]: 16000, [`d_${D1}`]: 31000 });
      expect(cat.rows.find((r: any) => r.section === 'Kategori' && r.label === 'Yemek')).toMatchObject({ [`d_${D2}`]: 15000, [`d_${D1}`]: 0 });
      // Toplam satırları yerinde kalır.
      expect(cat.rows.find((r: any) => r.label === 'Net ciro')).toMatchObject({ [`d_${D2}`]: 41000, [`d_${D1}`]: 47000 });
      const qty = await report('days-side', { days, groupBy: 'product', measure: 'quantity', branchId: A.branchId });
      expect(qty.rows.find((r: any) => r.section === 'Ürün (adet)' && r.label === 'Latte')).toMatchObject({ [`d_${D2}`]: 2, [`d_${D1}`]: 4 });
      const plain = await report('days-side', { days, branchId: A.branchId });
      expect(plain.rows.some((r: any) => r.section === 'Kategori' || r.section === 'Ürün')).toBe(false);
      // Dışa aktarmada da aynı satırlar.
      const csv = await api(A).get('/sales-reports/days-side/export').query({ days, groupBy: 'category', branchId: A.branchId }).expect(200);
      expect(csv.text).toContain('Kahve');
    });

    it('ürün süzgeci: personel tablosu ve kalem raporu yalnızca seçilen ürünleri sayar', async () => {
      const products = (await api(A).get('/sales-report-groups/products').expect(200)).body as any[];
      const latte = products.find((p) => p.name === 'Latte');
      const cheese = products.find((p) => p.name === 'Cheesecake');
      expect(latte && cheese).toBeTruthy();
      const keys = [latte.key, cheese.key].map(encodeURIComponent).join(',');
      const matrix = await report('staff-matrix', { from: D2, to: D1, groupBy: 'product', products: keys });
      expect(matrix.columns.map((c: any) => c.label)).toEqual(expect.arrayContaining(['Latte', 'Cheesecake']));
      expect(matrix.columns.map((c: any) => c.label)).not.toContain('Pizza');
      expect(matrix.totals.total).toBe(16000 + 10000 + 7000 + 24000 + 16000);
      const only = await report('staff-matrix', { from: D2, to: D1, groupBy: 'product', measure: 'quantity', products: encodeURIComponent(latte.key) });
      const ali = only.rows.find((r: any) => r.staff === 'Ali Garson');
      expect(ali.total).toBe(3);
      const items = await report('items', { from: D2, to: D1, products: encodeURIComponent(cheese.key) });
      expect(items.rows.map((r: any) => r.name)).toEqual(['Cheesecake', 'Cheesecake']);
      const tooMany = Array.from({ length: 101 }, (_, i) => `p${i}`).join(',');
      await api(A).get('/sales-reports/staff-matrix').query({ from: D2, to: D1, products: tooMany }).expect(400);
    });

    it('Masasız sekmesi: masası olmayan fişler, satış türü ve kanal kırılımı; satış türü süzgeci', async () => {
      const none = await report('tables-none', { from: D2, to: D1 });
      expect(none.count).toBe(3);
      expect(none.rows.map((r: any) => r.receipt).sort()).toEqual(['3002', '3003', '9101']);
      expect(none.rows.every((r: any) => r._saleId)).toBe(true);
      expect(none.cards.find((c: any) => c.key === 'net').value).toBe(15000 + 7000 + 9000);
      const types = none.sections.find((s: any) => s.title === 'Satış türüne göre');
      expect(types.rows.find((r: any) => r.label === 'Paket servis')).toMatchObject({ receipts: 2, net: 24000 });
      expect(types.rows.find((r: any) => r.label === 'Gel-al')).toMatchObject({ receipts: 1, net: 7000 });
      const takeaway = await report('tables-none', { from: D2, to: D1, orderType: 'TAKEAWAY' });
      expect(takeaway.rows.map((r: any) => r.receipt)).toEqual(['3003']);
      // Şube kapsamı: Kadıköy müdürü yalnızca kendi masasız fişini görür.
      const mine = await report('tables-none', { from: D2, to: D1 }, kmgr);
      expect(mine.rows.map((r: any) => r.receipt)).toEqual(['9101']);
      // Başka hesap boş görür.
      const other = await report('tables-none', { from: D2, to: D1 }, B, B);
      expect(other.count).toBe(0);
      // Katalogda gizli rapor olarak durur.
      const catalog = (await api(A).get('/sales-reports').expect(200)).body;
      const entry = (catalog.items ?? catalog).find((r: any) => r.slug === 'tables-none');
      expect(entry).toMatchObject({ hidden: true });
    });
  });

  // -------------------------------------------------------------------------
  describe('günlük özette fire maliyeti', () => {
    it('stok modülü kapalıyken fire özete girmez', async () => {
      await api(A).put('/modules/FINANCE').send({ enabled: true }).expect(200);
      const res = await api(A).get('/finance/reports/daily').query({ from: D0, to: D0 }).expect(200);
      expect(res.body.wasteIncluded).toBe(false);
      expect(res.body.total.wasteCost).toBeNull();
      const day = await api(A).get('/finance/reports/daily/day').query({ branchId: A.branchId, businessDate: D0 }).expect(200);
      expect(day.body.waste).toBeNull();
    });

    it('stok açıkken onaylı zayi kayıtları maliyetiyle girer; iptal edilen sayılmaz; gün dökümünde listelenir', async () => {
      await api(A).put('/modules/STOCK').send({ enabled: true }).expect(200);
      const units = (await api(A).get('/stock/units').expect(200)).body.items as any[];
      const unit = Object.fromEntries(units.map((u) => [u.abbreviation, u.id]));
      const warehouses = (await api(A).get('/stock/warehouses').expect(200)).body.items as any[];
      const depo = warehouses.find((w) => w.branchId === A.branchId).id;
      const catId = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Süt ürünleri' }).expect(201)).body.id;
      const sut = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: catId, name: 'Süt', unitId: unit.lt }).expect(201)).body.id;
      await api(A).post('/stock/entries').send({ warehouseId: depo, lines: [{ productId: sut, quantity: 10, unitId: unit.lt, unitPrice: 4000 }] }).expect(201);
      const reasons = (await api(A).get('/stock/waste-reasons').query({ businessId: A.businessId }).expect(200)).body.items as any[];
      const reasonId = reasons[0].id;
      const w1 = await api(A).post('/stock/wastes').send({ warehouseId: depo, lines: [{ productId: sut, quantity: 2, unitId: unit.lt, reasonId, note: 'Bozuldu' }] }).expect(201);
      const w2 = await api(A).post('/stock/wastes').send({ warehouseId: depo, lines: [{ productId: sut, quantity: 1, unitId: unit.lt, reasonId }] }).expect(201);
      await api(A).post(`/stock/wastes/${w2.body.items[0].id}/cancel`).send({ reason: 'Yanlış girildi' }).expect(200);
      expect(w1.body.items[0].id).toBeTruthy();

      const res = await api(A).get('/finance/reports/daily').query({ from: D0, to: D0 }).expect(200);
      expect(res.body.wasteIncluded).toBe(true);
      expect(res.body.total).toMatchObject({ wasteCost: 8000, wasteCount: 1, wasteUnpriced: 0 });
      expect(res.body.days[0]).toMatchObject({ date: D0, wasteCost: 8000, wasteCount: 1 });
      const merkez = res.body.byBranch.find((b: any) => b.branchId === A.branchId);
      expect(merkez).toMatchObject({ wasteCost: 8000, wasteCount: 1 });
      const kadikoy = res.body.byBranch.find((b: any) => b.branchId === kadikoyId);
      expect(kadikoy).toMatchObject({ wasteCost: 0, wasteCount: 0 });

      const day = await api(A).get('/finance/reports/daily/day').query({ branchId: A.branchId, businessDate: D0 }).expect(200);
      expect(day.body.waste).toMatchObject({ total: 8000, unpriced: 0 });
      expect(day.body.waste.items).toEqual([expect.objectContaining({ productName: 'Süt', quantity: 2, unit: 'lt', costAmount: 8000, note: 'Bozuldu' })]);

      const csv = await api(A).get('/finance/reports/daily/export').query({ from: D0, to: D0 }).expect(200);
      expect(csv.text).toContain('Fire maliyeti (TL)');

      // Başka hesap kendi özetinde bu fireyi görmez; bu şubenin gününü açamaz.
      await api(B, B).put('/modules/FINANCE').send({ enabled: true }).expect(200);
      await api(B, B).put('/modules/STOCK').send({ enabled: true }).expect(200);
      const other = await api(B, B).get('/finance/reports/daily').query({ from: D0, to: D0 }).expect(200);
      expect(other.body.total.wasteCost).toBe(0);
      const leak = await api(B, B).get('/finance/reports/daily/day').query({ branchId: A.branchId, businessDate: D0 });
      expect([403, 404]).toContain(leak.status);
    });
  });

  // -------------------------------------------------------------------------
  describe('sabit gider ayrıntısı', () => {
    let costId: string;

    it('tanım, ödeme planı, ödenen / bekleyen toplamları, bağlı gider ve geçmiş', async () => {
      const cats = (await api(A).get('/finance/categories').query({ businessId: A.businessId }).expect(200)).body.items as any[];
      const kira = cats.find((c) => c.name === 'Kira').id;
      // Aynı adlı cari kart varsa serbest metinle yazılan tedarikçi ona bağlanır.
      await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Mülk Sahibi' }).expect(201);
      const made = await api(A)
        .post('/finance/recurring-costs')
        .send({ branchId: A.branchId, categoryId: kira, name: 'Depo kirası', supplierName: 'Mülk Sahibi', amount: 5_000, schedule: 'DAILY', startDate: D2 })
        .expect(201);
      costId = made.body.id;
      const first = await api(A).get(`/finance/recurring-costs/${costId}`).expect(200);
      expect(first.body.cost).toMatchObject({ id: costId, name: 'Depo kirası', amount: 5_000, schedule: 'DAILY' });
      expect(first.body.supplier).toMatchObject({ name: 'Mülk Sahibi', archived: false });
      expect(first.body.totals).toMatchObject({ paid: 0, paidCount: 0, overdueCount: 2, overdue: 10_000 });
      expect(first.body.occurrences[0].dueDate > first.body.occurrences[first.body.occurrences.length - 1].dueDate).toBe(true);
      const d2 = first.body.occurrences.find((o: any) => o.dueDate === D2);
      await api(A).post(`/finance/recurring-costs/occurrences/${d2.id}/pay`).send({ amount: 5_500 }).expect(200);
      const d1 = first.body.occurrences.find((o: any) => o.dueDate === D1);
      await api(A).post(`/finance/recurring-costs/occurrences/${d1.id}/skip`).send({ note: 'Tatil' }).expect(200);

      const after = (await api(A).get(`/finance/recurring-costs/${costId}`).expect(200)).body;
      expect(after.totals).toMatchObject({ paid: 5_500, paidCount: 1, overdueCount: 0, skippedCount: 1, lastPaidDate: D2, lastPaidAmount: 5_500 });
      const paid = after.occurrences.find((o: any) => o.dueDate === D2);
      expect(paid.expense).toMatchObject({ amount: 5_500, businessDate: D2, deleted: false });
      expect(after.history.map((h: any) => h.action)).toEqual(expect.arrayContaining(['finance.recurring_skipped']));
      expect(after.history.length).toBeGreaterThanOrEqual(3);
      expect(after.history.find((h: any) => h.action === 'finance.recurring_paid')).toMatchObject({ label: 'Sabit maliyet ödendi işaretlendi' });
      expect(after.monthlyEstimate).toBeGreaterThan(0);
    });

    it('kapsam ve yalıtım: başka şubenin müdürü 403, başka hesap 404, yanlış kimlik 400', async () => {
      await api(kmgr).get(`/finance/recurring-costs/${costId}`).expect(403);
      await api(B, B).get(`/finance/recurring-costs/${costId}`).expect(404);
      await api(A).get('/finance/recurring-costs/yok').expect(400);
    });

    it('arşivlenen sabit gider de açılır; aylık karşılığı sıfırdır', async () => {
      await api(A).post(`/finance/recurring-costs/${costId}/archive`).expect(200);
      const res = await api(A).get(`/finance/recurring-costs/${costId}`).expect(200);
      expect(res.body.monthlyEstimate).toBe(0);
      expect(res.body.cost.archivedAt).toBeTruthy();
    });
  });

  // -------------------------------------------------------------------------
  describe('ek paket kategorileri', () => {
    it('her modül bir kategoriyle gelir', async () => {
      const res = await api(A).get('/modules').expect(200);
      const items = (res.body.items ?? res.body) as any[];
      expect(items.length).toBeGreaterThan(0);
      for (const m of items) expect(['sales', 'staff', 'finance', 'connections']).toContain(m.category);
      expect(items.find((m) => m.key === 'STOCK')).toMatchObject({ category: 'finance', categoryLabel: 'Finans ve stok' });
      expect(items.find((m) => m.key === 'BONUS')).toMatchObject({ category: 'staff', categoryLabel: 'Personel' });
      expect(items.find((m) => m.key === 'SALES')).toMatchObject({ category: 'sales', categoryLabel: 'Satış ve müşteri' });
    });
  });
});
