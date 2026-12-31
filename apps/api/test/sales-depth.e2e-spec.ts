/**
 * Satış verisini derinleştirme (38. aşama): kasadan gelen ek alanlar
 * (gönderim, dosya, fiyat değişikliği), iş günü kuralı, derin raporlar,
 * dışa aktarma, ürün rapor grupları; hesap yalıtımı, şube kapsamı ve modül
 * kapalıyken erişim.
 */
import { INestApplication } from '@nestjs/common';
import { unzipSync } from 'fflate';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';
// Yardımcılar önce yüklenir (reflect-metadata); DTO dosyası ona ihtiyaç duyar.
// eslint-disable-next-line import/order
import { DEPTH_REPORTS, NETWORK_REPORTS } from '../src/sales/dto';

/** Excel'in n'inci sayfası: satır satır hücre değerleri (metin ya da sayı). */
const xlsxRows = (body: Buffer, n = 1) => {
  const xml = Buffer.from(unzipSync(new Uint8Array(body))[`xl/worksheets/sheet${n}.xml`]).toString('utf8');
  return [...xml.matchAll(/<row [^>]*>(.*?)<\/row>/gs)].map((r) => [...r[1].matchAll(/<c [^>]*?(?:\/>|>(.*?)<\/c>)/gs)].map((c) => {
    const text = c[1]?.match(/<t[^>]*>(.*?)<\/t>/s)?.[1];
    const value = c[1]?.match(/<v>(.*?)<\/v>/)?.[1];
    return text ?? (value === undefined ? null : Number(value));
  }));
};

const DAY = 86_400_000;
const dayOf = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
/** İstanbul saatiyle verilen gün ve saat. */
const ist = (day: string, time: string) => `${day}T${time}:00+03:00`;

describe('satış derinliği', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let mgrToken: string;
  let merkezKey: string;
  let fileSourceId: string;

  const D = dayOf(-3);
  const D1 = dayOf(-2);
  const range = { from: D, to: D1 };

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const push = (key: string, path = '/integrations/sales') => request(app.getHttpServer()).post(path).set('Authorization', `Bearer ${key}`);
  const report = async (slug: string, query: Record<string, unknown> = {}, who: { token: string } = A, account = A) =>
    (await api(who, account).get(`/sales-reports/${slug}`).query({ ...range, ...query }).expect(200)).body;
  const binary = (res: any, cb: (e: Error | null, b: Buffer) => void) => {
    const chunks: Buffer[] = [];
    res.on('data', (c: Buffer) => chunks.push(c));
    res.on('end', () => cb(null, Buffer.concat(chunks)));
  };
  const card = (body: any, key: string) => body.cards.find((c: any) => c.key === key)?.value;

  async function keyFor(branchId: string) {
    const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: `Kasa ${branchId.slice(0, 4)}`, kind: 'API' }).expect(201);
    return (await api(A).post(`/sales-sources/${src.body.id}/keys`).send({ branchId, name: 'Kasa' }).expect(201)).body.key as string;
  }

  const s1 = {
    externalId: 'S1',
    receiptNo: '2001',
    soldAt: ist(D, '12:30'),
    total: 300,
    discountTotal: 30,
    discountName: 'Öğrenci',
    discountReason: 'Kart gösterdi',
    table: 'B4',
    tableSection: 'Bahçe',
    guestCount: 3,
    channel: 'Salon',
    tip: 20,
    serviceCharge: 10,
    device: 'Kasa 1',
    openedAt: ist(D, '11:40'),
    closedAt: ist(D, '12:30'),
    staff: { id: 'G1', name: 'Ali Garson' },
    items: [
      { name: 'Latte', quantity: 2, unitPrice: 80, category: 'Kahve', taxRate: 10 },
      { name: 'Cheesecake', quantity: 1, unitPrice: 130, category: 'Tatlı', taxRate: 10 },
      { name: 'Su', quantity: 1, unitPrice: 20, category: 'İçecek', treat: true },
      { name: 'Çay', quantity: 1, unitPrice: 30, category: 'İçecek', removed: true, removeReason: 'Yanlış girildi', removedBy: { id: 'G1', name: 'Ali Garson' } },
      { name: 'Tost', quantity: 1, unitPrice: 90, category: 'Yemek', waste: true, sentToKitchen: true },
    ],
    payments: [
      { method: 'Kredi Kartı', amount: 200, bank: 'Banka A', authCode: 'A1', reference: 'R1', terminalId: 'T7', cardLast4: '1234' },
      { method: 'Nakit', amount: 100 },
      { method: 'Kredi Kartı', amount: 300, status: 'FAILED' },
    ],
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Derin Kafe');
    B = await signup(app, 'Öbür Hesap');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === 'Şube Müdürü');
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('derin'), roleId: role.id, units: [{ branchId: kadikoyId }] }).expect(201);
    mgrToken = (
      await request(app.getHttpServer())
        .post('/invitations/accept')
        .send({ token: inv.body.token, fullName: 'Müdür Kadıköy', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
        .expect(200)
    ).body.accessToken;

    merkezKey = await keyFor(A.branchId);
    const kadikoyKey = await keyFor(kadikoyId);
    await push(merkezKey)
      .send({
        sales: [
          s1,
          { externalId: 'S2', receiptNo: '2002', soldAt: ist(D1, '01:30'), total: 100, table: 'B4', tableSection: 'Bahçe', guestCount: 2, channel: 'Salon', staff: { id: 'G2', name: 'Veli Garson' }, items: [{ name: 'Bira', quantity: 2, unitPrice: 50, category: 'İçecek' }], payments: [{ method: 'Nakit', amount: 100 }] },
          { externalId: 'S3', receiptNo: '2003', soldAt: ist(D, '20:00'), total: 150, channel: 'Paket', device: 'Kasa 2', items: [{ name: 'Pizza', quantity: 1, unitPrice: 150, category: 'Yemek' }], payments: [{ method: 'Kredi Kartı', amount: 150, bank: 'Banka B' }] },
          { externalId: 'S4', soldAt: ist(D, '21:00'), status: 'OPEN', total: 80, table: 'S1', tableSection: 'Salon', guestCount: 2, items: [{ name: 'Latte', quantity: 1, unitPrice: 80, category: 'Kahve' }] },
          { externalId: 'S5', receiptNo: '2005', soldAt: ist(D, '13:00'), status: 'CANCELLED', total: 60, cancelNote: 'Müşteri vazgeçti', cancelledBy: { name: 'Veli Garson' }, items: [{ name: 'Çay', quantity: 2, unitPrice: 30, category: 'İçecek' }] },
        ],
      })
      .expect(200);
    await push(kadikoyKey)
      .send({ sales: [{ externalId: 'K1', receiptNo: '9001', soldAt: ist(D, '10:00'), total: 500, table: 'K1', guestCount: 4, channel: 'Salon', items: [{ name: 'Kahvaltı', quantity: 2, unitPrice: 250, category: 'Yemek' }], payments: [{ method: 'Nakit', amount: 500 }] }] })
      .expect(200);
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  describe('veri alma', () => {
    it('ek alanlar fişte görünür: masa, kişi, kanal, bahşiş, ikram, silinen kalem, banka künyesi', async () => {
      const list = (await api(A).get('/sales').query({ ...range, branchId: A.branchId, q: '2001' }).expect(200)).body;
      expect(list.rows).toHaveLength(1);
      expect(list.rows[0]).toMatchObject({ tableName: 'B4', guestCount: 3, channel: 'Salon' });
      const d = (await api(A).get(`/sales/${list.rows[0].id}`).expect(200)).body;
      expect(d).toMatchObject({
        businessDate: D, tableName: 'B4', tableSection: 'Bahçe', guestCount: 3, channel: 'Salon', tipTotal: 2000, serviceCharge: 1000, treatTotal: 2000,
        discountName: 'Öğrenci', discountReason: 'Kart gösterdi', deviceName: 'Kasa 1', total: 30000, paidTotal: 30000,
      });
      expect(d.items.map((i: any) => i.name).sort()).toEqual(['Cheesecake', 'Latte', 'Su']);
      expect(d.items.find((i: any) => i.name === 'Su')).toMatchObject({ treat: true, total: 0, grossTotal: 2000 });
      expect(d.removedItems).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'Çay', total: 3000, waste: false, reason: 'Yanlış girildi', removedByName: 'Ali Garson' }), expect.objectContaining({ name: 'Tost', total: 9000, waste: true, sentToKitchen: true })]));
      expect(d.payments).toEqual(expect.arrayContaining([expect.objectContaining({ amount: 20000, bank: expect.objectContaining({ bankName: 'Banka A', authCode: 'A1', referenceNo: 'R1', terminalId: 'T7', cardLast4: '1234' }) })]));
      expect(d.voidPayments).toEqual([expect.objectContaining({ amount: 30000, state: 'FAILED' })]);
    });

    it('açık adisyon ve iptal ciroya katılmaz; açık adisyon süzgeci', async () => {
      const sum = (await api(A).get('/sales/summary').query({ ...range, branchId: A.branchId }).expect(200)).body;
      expect(sum.totals).toMatchObject({ net: 55000, receipts: 3, cancelledCount: 1 });
      const open = (await api(A).get('/sales').query({ ...range, kind: 'OPEN' }).expect(200)).body;
      expect(open.rows).toEqual([expect.objectContaining({ status: 'OPEN', total: 8000, tableName: 'S1', flags: [] })]);
      const cancelled = (await api(A).get('/sales').query({ ...range, kind: 'CANCELLED' }).expect(200)).body;
      const d = (await api(A).get(`/sales/${cancelled.rows[0].id}`).expect(200)).body;
      expect(d).toMatchObject({ cancelNote: 'Müşteri vazgeçti', cancelledByName: 'Veli Garson' });
    });

    it('aynı fiş yeniden gönderilince ek kayıtlar çoğalmaz; açık adisyon kapanınca satışa döner', async () => {
      await push(merkezKey).send({ sales: [s1] }).expect(200);
      const n = await db.query(`SELECT (SELECT count(*)::int FROM sale_removed_items r JOIN sales s ON s.id = r.sale_id WHERE s.account_id = $1) AS removed, (SELECT count(*)::int FROM sale_void_payments v WHERE v.account_id = $1) AS void`, [A.accountId]);
      expect(n.rows[0]).toEqual({ removed: 2, void: 1 });
    });

    it('fiyat değişiklikleri: gönderilir, yinelenen kayıt atlanır, başka şubenin anahtarı karışmaz', async () => {
      const body = { priceChanges: [{ externalId: 'PC1', product: 'Latte', category: 'Kahve', oldPrice: 80, newPrice: 90, reason: 'Zam', changedBy: { name: 'Ali Garson' }, changedAt: ist(D, '09:00') }] };
      const first = await push(merkezKey, '/integrations/sales/price-changes').send(body).expect(200);
      expect(first.body).toMatchObject({ received: 1, saved: 1 });
      const again = await push(merkezKey, '/integrations/sales/price-changes').send(body).expect(200);
      expect(again.body).toMatchObject({ received: 1, saved: 0 });
      await push('yanlis-anahtar', '/integrations/sales/price-changes').send(body).expect(401);
      const r = await report('price-changes');
      expect(r.rows).toEqual([expect.objectContaining({ name: 'Latte', oldPrice: 8000, newPrice: 9000, diff: 1000, change: 12.5, changedBy: 'Ali Garson', branch: 'Merkez' })]);
    });

    it('dosyadan içe aktarma: masa, kişi, kanal, ikram ve silinen satır sütunları', async () => {
      const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, branchId: kadikoyId, name: 'Dosya', kind: 'FILE' }).expect(201);
      fileSourceId = src.body.id;
      const fields = (await api(A).get('/sales-sources/fields').expect(200)).body.map((f: any) => f.key);
      expect(fields).toEqual(expect.arrayContaining(['table', 'guestCount', 'channel', 'treat', 'removed', 'waste', 'tip', 'device', 'bank']));
      const rows = [
        ['Fiş', 'Tarih', 'Ürün', 'Adet', 'Tutar', 'Masa', 'Kişi', 'Kanal', 'İkram', 'Silindi', 'Ödeme', 'Garson'],
        ['D1', `${D} 18:00`, 'Menemen', '1', '120,00', 'K7', '2', 'Salon', '', '', 'Nakit', 'Can'],
        ['D1', `${D} 18:00`, 'Ayran', '1', '25,00', 'K7', '2', 'Salon', 'Evet', '', 'Nakit', 'Can'],
        ['D1', `${D} 18:00`, 'Çorba', '1', '60,00', 'K7', '2', 'Salon', '', 'Evet', 'Nakit', 'Can'],
      ];
      const mapping = { rowMode: 'ITEM', dateOrder: 'YMD', decimalSeparator: ',', columns: { externalId: 'Fiş', date: 'Tarih', itemName: 'Ürün', quantity: 'Adet', lineTotal: 'Tutar', table: 'Masa', guestCount: 'Kişi', channel: 'Kanal', treat: 'İkram', removed: 'Silindi', payment: 'Ödeme', staff: 'Garson' } };
      const res = await api(A).post(`/sales-sources/${fileSourceId}/imports`).send({ fileName: 'derin.csv', rows, mapping }).expect(201);
      expect(res.body).toMatchObject({ createdCount: 1, errorCount: 0, netTotal: 12000 });
      const list = (await api(A).get('/sales').query({ ...range, branchId: kadikoyId, q: 'D1' }).expect(200)).body;
      const d = (await api(A).get(`/sales/${list.rows[0].id}`).expect(200)).body;
      expect(d).toMatchObject({ total: 12000, tableName: 'K7', guestCount: 2, channel: 'Salon', treatTotal: 2500, staffName: 'Can' });
      expect(d.items.find((i: any) => i.name === 'Ayran')).toMatchObject({ treat: true, total: 0 });
      expect(d.removedItems).toEqual([expect.objectContaining({ name: 'Çorba', total: 6000 })]);
    });
  });

  describe('iş günü kuralı', () => {
    it('kesim saati yokken gece yarısından sonraki satış ertesi güne yazılır', async () => {
      const r = await report('ledger', { branchId: A.branchId });
      expect(r.rows.map((x: any) => [x.day, x.receipts, x.net])).toEqual([
        [D1, 1, 10000],
        [D, 2, 45000],
      ]);
      const day = r.rows[1];
      expect(day).toMatchObject({ guests: 3, gross: 45000, discount: 3000, treat: 2000, service: 1000, tip: 2000, cancelled: 6000, removed: 3000, waste: 9000, openCount: 1, pay_CASH: 10000, pay_CARD: 35000, tax_1000: 2636, tax: 2636, taxBase: 26364, taxUnknown: 15000 });
      expect(day._link).toEqual({ slug: 'ledger-day', params: { day: D } });
      expect(r.totals).toMatchObject({ net: 55000, receipts: 3 });
    });

    it('kesim saati girilince fişler yeniden günlenir; raporlar iş gününe göre toplar', async () => {
      const before = (await api(A).get('/sales-reports/day-rule').expect(200)).body;
      expect(before.find((b: any) => b.branchId === A.branchId)).toMatchObject({ cutoffHour: null, effectiveHour: 0, source: 'NONE', canManage: true });
      await api(A).put(`/sales-reports/day-rule/${A.branchId}`).send({ cutoffHour: 13 }).expect(400);
      await api({ token: mgrToken }).put(`/sales-reports/day-rule/${A.branchId}`).send({ cutoffHour: 4 }).expect(403);
      await api(B, B).put(`/sales-reports/day-rule/${A.branchId}`).send({ cutoffHour: 4 }).expect(404);
      await api(A).put(`/sales-reports/day-rule/${A.branchId}`).send({ cutoffHour: 4 }).expect(200);
      const after = (await api(A).get('/sales-reports/day-rule').expect(200)).body;
      expect(after.find((b: any) => b.branchId === A.branchId)).toMatchObject({ cutoffHour: 4, effectiveHour: 4, source: 'BRANCH' });
      const r = await report('ledger', { branchId: A.branchId });
      expect(r.rows.map((x: any) => [x.day, x.receipts, x.net])).toEqual([[D, 3, 55000]]);
      const sum = (await api(A).get('/sales/summary').query({ from: D, to: D, branchId: A.branchId }).expect(200)).body;
      expect(sum.totals).toMatchObject({ net: 55000, receipts: 3 });
      const audit = await db.query(`SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'sales.day_rule_set'`, [A.accountId]);
      expect(audit.rows).toEqual([{ meta: { from: null, to: 4 } }]);
    });

    it('kesimden sonra gelen satış da kurala uyar; kasanın gönderdiği iş günü kuralın yerine geçer', async () => {
      await push(merkezKey)
        .send({
          sales: [
            { externalId: 'S6', soldAt: ist(D1, '03:10'), total: 40, channel: 'Salon', items: [{ name: 'Çay', quantity: 2, unitPrice: 20, category: 'İçecek' }], payments: [{ method: 'Nakit', amount: 40 }] },
            { externalId: 'S7', soldAt: ist(D1, '03:20'), total: 10, businessDate: D1, items: [{ name: 'Simit', quantity: 1, unitPrice: 10, category: 'Yemek' }] },
          ],
        })
        .expect(200);
      const r = await report('ledger', { branchId: A.branchId });
      expect(r.rows.map((x: any) => [x.day, x.receipts, x.net])).toEqual([
        [D1, 1, 1000],
        [D, 4, 59000],
      ]);
    });

    it('çalışma saatleri gece yarısını geçen şubede kapanış saati kesim sayılır', async () => {
      await db.query(`UPDATE sales SET sold_at = $2 WHERE account_id = $1 AND external_id = 'K1'`, [A.accountId, new Date(ist(D1, '00:30'))]);
      expect((await report('ledger', { branchId: kadikoyId })).rows.map((x: any) => x.day)).toEqual([D1, D]);
      await api(A).put(`/sales-targets/${kadikoyId}`).send({ dailyAmounts: [1000, 1000, 1000, 1000, 1000, 1000, 1000], openHour: 10, closeHour: 2, checkHour: 9 }).expect(200);
      const rule = (await api(A).get('/sales-reports/day-rule').expect(200)).body.find((b: any) => b.branchId === kadikoyId);
      expect(rule).toMatchObject({ cutoffHour: null, effectiveHour: 2, source: 'HOURS' });
      expect((await report('ledger', { branchId: kadikoyId })).rows.map((x: any) => x.day)).toEqual([D]);
    });
  });

  describe('raporlar', () => {
    const merkez = { branchId: '' };
    beforeAll(() => {
      merkez.branchId = A.branchId;
    });

    it('rapor listesi ve süzgeç seçenekleri', async () => {
      const cat = (await api(A).get('/sales-reports').expect(200)).body;
      expect(cat.map((c: any) => c.slug).sort()).toEqual([...DEPTH_REPORTS, ...NETWORK_REPORTS].sort());
      expect(cat.every((c: any) => c.title && c.description && c.group)).toBe(true);
      expect((await api(A).get('/sales-reports/ledger').query(range).expect(200)).body.businessDay).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      const o = (await api(A).get('/sales-reports/options').query(range).expect(200)).body;
      expect(o.categories).toEqual(expect.arrayContaining(['Kahve', 'Tatlı', 'Yemek', 'İçecek']));
      expect(o.channels).toEqual(['Paket', 'Salon']);
      expect(o.devices).toEqual(['Kasa 1', 'Kasa 2']);
      expect(o.staff.map((s: any) => s.label)).toEqual(expect.arrayContaining(['Ali Garson', 'Veli Garson']));
      expect(o.tables.map((t: any) => t.label)).toEqual(expect.arrayContaining(['Bahçe / B4', 'K1']));
      await api(A).get('/sales-reports/yok').expect(404);
      await api(A).get('/sales-reports/items').query({ from: '2026-13-45' }).expect(400);
      await api(A).get('/sales-reports/items').query({ from: D1, to: D }).expect(400);
    });

    it('kalem dökümü: süzgeçler, toplamlar, sayfalama', async () => {
      const r = await report('items', merkez);
      expect(r.count).toBe(7);
      expect(card(r, 'treat')).toBe(2000);
      expect(r.totals).toMatchObject({ total: 59000, treatValue: 2000 });
      const latte = r.rows.find((x: any) => x.name === 'Latte');
      expect(latte).toMatchObject({ day: D, branch: 'Merkez', receipt: '2001', table: 'B4', category: 'Kahve', quantity: 2, unitPrice: 8000, total: 16000, staff: 'Ali Garson', channel: 'Salon', status: 'Tamamlandı' });
      expect(latte.at).toBe(`${D} 12:30`);
      expect((await report('items', { ...merkez, line: 'treat' })).rows.map((x: any) => x.name)).toEqual(['Su']);
      expect((await report('items', { ...merkez, category: 'Kahve' })).count).toBe(1);
      expect((await report('items', { ...merkez, state: 'open' })).rows.map((x: any) => x.status)).toEqual(['Açık']);
      expect((await report('items', { ...merkez, state: 'cancelled' })).rows.map((x: any) => x.name)).toEqual(['Çay']);
      expect((await report('items', { ...merkez, channel: 'Paket' })).rows.map((x: any) => x.name)).toEqual(['Pizza']);
      expect((await report('items', { ...merkez, device: 'kasa 1' })).count).toBe(3);
      expect((await report('items', { ...merkez, q: 'chee' })).rows.map((x: any) => x.name)).toEqual(['Cheesecake']);
      const page = await report('items', { ...merkez, limit: 2, offset: 2 });
      expect(page.rows).toHaveLength(2);
      expect(page.count).toBe(7);
    });

    it('kalem dökümünde iade satırı eksidir; satırların ve dosyanın toplamı alttaki toplamı tutar', async () => {
      const C = await signup(app, 'İade Kafe');
      const src = (await api(C, C).post('/sales-sources').send({ businessId: C.businessId, name: 'Kasa', kind: 'API' }).expect(201)).body.id;
      const key = (await api(C, C).post(`/sales-sources/${src}/keys`).send({ branchId: C.branchId, name: 'Kasa' }).expect(201)).body.key;
      const tost = (quantity: number) => ({ name: 'Tost', quantity, unitPrice: 100, discount: 10 * quantity, total: 90 * quantity, category: 'Yemek' });
      await push(key).send({ sales: [
        { externalId: 'R1', receiptNo: '1', soldAt: ist(D, '12:00'), total: 180, items: [tost(2)] },
        { externalId: 'R2', receiptNo: '2', soldAt: ist(D, '13:00'), type: 'RETURN', total: 90, items: [tost(1)] },
      ] }).expect(200);
      const r = await report('items', {}, C, C);
      expect(r.rows.find((x: any) => x.receipt === '2')).toMatchObject({ quantity: -1, unitPrice: 10000, total: -9000, discount: -1000, gross: -10000 });
      const sum = (k: string) => r.rows.reduce((t: number, x: any) => t + x[k], 0);
      expect(r.totals).toMatchObject({ quantity: 1, total: 9000, discount: 1000 });
      expect([sum('quantity'), sum('total'), sum('discount')]).toEqual([1, 9000, 1000]);
      const file = await api(C, C).get('/sales-reports/items/export').query({ ...range, format: 'csv' }).buffer(true).parse(binary).expect(200);
      expect(file.body.toString('utf8')).toContain(';-1;100;-90;-10;-100;');
    });

    it('ödemeler: banka künyesi, başarısız ödeme, arama', async () => {
      const r = await report('payments', merkez);
      expect(card(r, 'ok')).toBe(59000);
      expect(card(r, 'failed')).toBe(30000);
      expect(r.count).toBe(6);
      const hit = await report('payments', { ...merkez, q: 'R1' });
      expect(hit.rows).toEqual([expect.objectContaining({ receipt: '2001', amount: 20000, bank: 'Banka A', authCode: 'A1', reference: 'R1', terminal: 'T7', card: '**** 1234', state: 'Geçerli' })]);
      const failed = await report('payments', { ...merkez, payState: 'failed' });
      expect(failed.rows).toEqual([expect.objectContaining({ amount: 30000, state: 'Başarısız' })]);
      expect((await report('payments', { ...merkez, method: 'CASH' })).rows.every((x: any) => x.method === 'Nakit')).toBe(true);
      expect(r.sections[0].rows.reduce((a: number, x: any) => a + x.amount, 0)).toBe(59000);
    });

    it('gün defteri ayrıntısı: günün fişleri, KDV ve ödeme dökümü', async () => {
      const r = await report('ledger-day', { ...merkez, day: D });
      expect(r.count).toBe(6);
      expect(card(r, 'net')).toBe(59000);
      expect(card(r, 'waste')).toBe(9000);
      expect(r.rows.map((x: any) => x.status).sort()).toEqual(['Açık', 'Tamamlandı', 'Tamamlandı', 'Tamamlandı', 'Tamamlandı', 'İptal'].sort());
      expect(r.sections[0].rows).toEqual([{ rate: '%10', base: 26364, tax: 2636 }, { rate: 'Kalemlere dağılmayan', base: 1000, tax: null }, { rate: 'Oranı bilinmeyen', base: 29000, tax: null }]);
      expect(r.sections[1].rows.map((x: any) => [x.method, x.amount])).toEqual([['Nakit', 24000], ['Kredi/banka kartı', 35000]]);
    });

    it('fiş dökümü: her fiş KDV ve ödemesiyle bir satır; toplamı gün defterinin toplamıdır', async () => {
      const r = await report('ledger-receipts', merkez);
      const days = await report('ledger', merkez);
      const keys = ['receiptTotal', 'discount', 'treat', 'service', 'tip', 'cancelled', 'taxBase', 'tax', 'tax_1000', 'taxUnknown', 'unallocated', 'paymentTotal', 'pay_CASH', 'pay_CARD'];
      for (const k of keys) expect([k, r.totals[k]]).toEqual([k, days.totals[k]]);
      const sum = (k: string) => r.rows.reduce((a: number, x: any) => a + x[k], 0);
      for (const k of ['receiptTotal', 'paymentTotal', 'pay_CASH', 'discount', 'cancelled']) expect([k, sum(k)]).toEqual([k, r.totals[k]]);
      expect(r.count).toBe(r.rows.length);
      expect(r.rows.map((x: any) => x.status)).not.toContain('Açık');
      expect(r.rows.find((x: any) => x.status === 'İptal')).toMatchObject({ receiptTotal: 0, paymentTotal: 0, cancelled: 6000 });
      // Hiç kullanılmayan ödeme tipi sütun açmaz.
      expect(r.columns.map((x: any) => x.key)).toEqual(expect.arrayContaining(['base_1000', 'tax_1000', 'pay_CASH', 'pay_CARD']));
      expect(r.columns.map((x: any) => x.key)).not.toContain('pay_ONLINE');

      const second = await report('ledger-receipts', { ...merkez, limit: 1, offset: 1 });
      expect(second.rows).toEqual([expect.objectContaining({ _saleId: r.rows[1]._saleId, receiptTotal: r.rows[1].receiptTotal, tax: r.rows[1].tax })]);
      expect([second.count, second.totals.tax]).toEqual([r.count, r.totals.tax]);
      await api(A).get('/sales-reports/ledger-receipts').query({ from: '2026-01-01', to: '2026-04-30' }).expect(400);
    });

    it('şube ciroları: şubeler yan yana, pay ve önceki dönem', async () => {
      const r = await report('branches');
      expect(r.rows.map((x: any) => [x.branch, x.net])).toEqual([['Kadıköy', 62000], ['Merkez', 60000]]);
      expect(r.rows[1]).toMatchObject({ receipts: 5, guests: 5, pay_CASH: 24000, pay_CARD: 35000, prevNet: 0, change: null, cancelled: 6000 });
      expect(r.totals).toMatchObject({ net: 122000, share: 100 });
      expect(r.rows[0].share + r.rows[1].share).toBeCloseTo(100, 0);
    });

    it('kasa özeti: kartlar ve kırılımlar', async () => {
      const r = await report('register', merkez);
      expect(card(r, 'net')).toBe(60000);
      expect(card(r, 'tip')).toBe(2000);
      expect(card(r, 'service')).toBe(1000);
      expect(card(r, 'open')).toBe(8000);
      expect(card(r, 'cancelled')).toBe(6000);
      const ch = await report('register', { ...merkez, groupBy: 'channel' });
      expect(ch.rows.map((x: any) => [x.label, x.amount])).toEqual([['Salon', 44000], ['Paket', 15000], ['Kanal bilgisi yok', 1000]]);
      const bank = await report('register', { ...merkez, groupBy: 'bank' });
      expect(bank.rows.map((x: any) => [x.label, x.amount])).toEqual(expect.arrayContaining([['Banka A', 20000], ['Banka B', 15000]]));
      const dev = await report('register', { ...merkez, groupBy: 'device' });
      expect(dev.rows.find((x: any) => x.label === 'Kasa 1')).toMatchObject({ amount: 30000, count: 1 });
      const type = await report('register', { ...merkez, groupBy: 'orderType' });
      expect(type.rows.find((x: any) => x.label === 'Paket servis')).toMatchObject({ amount: 15000 });
    });

    it('açık adisyonlar', async () => {
      const r = await report('open-checks', merkez);
      expect(r.rows).toEqual([expect.objectContaining({ table: 'S1', section: 'Salon', guests: 2, total: 8000, lines: 1 })]);
      expect(card(r, 'total')).toBe(8000);
    });

    it('satış sayıları: adet, ikram, asgari satış, kategoriye göre', async () => {
      const r = await report('sell-counts', merkez);
      expect(r.rows.find((x: any) => x.label === 'Latte')).toMatchObject({ quantity: 2, revenue: 16000, avgPrice: 8000, receipts: 1, category: 'Kahve' });
      expect(r.rows.find((x: any) => x.label === 'Su')).toMatchObject({ quantity: 1, treatQty: 1, revenue: 0, treatValue: 2000 });
      expect(card(r, 'revenue')).toBe(59000);
      expect((await report('sell-counts', { ...merkez, minQty: 2 })).rows.map((x: any) => x.label).sort()).toEqual(['Bira', 'Latte', 'Çay']);
      const cat = await report('sell-counts', { ...merkez, groupBy: 'category' });
      expect(cat.rows.find((x: any) => x.label === 'Yemek')).toMatchObject({ revenue: 16000, products: 2 });
      const ali = (await api(A).get('/sales-reports/options').query(range).expect(200)).body.staff.find((x: any) => x.label === 'Ali Garson').value;
      expect((await report('sell-counts', { ...merkez, staff: ali })).rows.map((x: any) => x.label).sort()).toEqual(['Cheesecake', 'Latte', 'Su']);
    });

    it('zaman kırılımı: ürün × gün, saat, yıllık görünüm ve aralık sınırı', async () => {
      const p = await report('matrix', { ...merkez, dim: 'product', bucket: 'day', measure: 'quantity' });
      expect(p.columns.map((c: any) => c.label)).toEqual(['Ürün', D, D1, 'Toplam']);
      expect(p.rows.find((x: any) => x.label === 'Latte')).toMatchObject({ [`b_${D}`]: 2, [`b_${D1}`]: 0, total: 2 });
      const h = await report('matrix', { ...merkez, dim: 'total', bucket: 'hour' });
      expect(h.rows[0]).toMatchObject({ b_12: 30000, b_20: 15000, b_01: 10000, b_03: 5000, total: 60000 });
      expect(h.chart.labels).toHaveLength(24);
      const pay = await report('matrix', { ...merkez, dim: 'payment', bucket: 'weekday' });
      expect(pay.rows.reduce((a: number, x: any) => a + x.total, 0)).toBe(59000);
      const y = (await api(A).get('/sales-reports/matrix').query({ bucket: 'year', dim: 'category', branchId: A.branchId }).expect(200)).body;
      expect(y.columns.length).toBeGreaterThanOrEqual(3);
      expect(y.rows.find((x: any) => x.label === 'Kahve').total).toBe(16000);
      await api(A).get('/sales-reports/matrix').query({ bucket: 'day', from: dayOf(-200), to: dayOf(0) }).expect(400);
      await api(A).get('/sales-reports/matrix').query({ ...range, dim: 'total', measure: 'quantity' }).expect(400);
    });

    it('kategori karşılaştırma: iki serbest aralık', async () => {
      const r = await report('category-compare', { ...merkez, from: D, to: D, from2: D1, to2: D1 });
      expect(r.rows.find((x: any) => x.label === 'Kahve')).toMatchObject({ qtyA: 2, revA: 16000, qtyB: 0, revB: 0, diff: 16000, change: null });
      expect(r.rows.find((x: any) => x.label === 'Yemek')).toMatchObject({ revA: 15000, revB: 1000, diff: 14000, change: 1400 });
      expect(r.totals).toMatchObject({ revA: 58000, revB: 1000 });
      const prod = await report('category-compare', { ...merkez, from: D, to: D, groupBy: 'product' });
      expect(prod.rows.find((x: any) => x.label === 'Pizza')).toMatchObject({ revA: 15000, revB: 0 });
    });

    it('gün karşılaştırma: aynı saate kadar, ödeme tipi ve kanala göre; günler yan yana', async () => {
      const r = await report('day-compare', { ...merkez, day: D, day2: D1, until: '13:00' });
      const row = (section: string, label: string) => r.rows.find((x: any) => x.section === section && x.label === label);
      expect(row('Toplam', 'Net ciro')).toMatchObject({ a: 30000, b: 1000, diff: 29000, countA: 1 });
      expect(row('Ödeme tipi', 'Nakit')).toMatchObject({ a: 10000 });
      expect(row('Kanal', 'Salon')).toMatchObject({ a: 30000 });
      // 02:00, kesim saatinden (04:00) önce: iş gününün gece yarısından sonraki kısmı.
      const late = await report('day-compare', { ...merkez, day: D, day2: D1, until: '02:00' });
      expect(late.rows.find((x: any) => x.label === 'Net ciro')).toMatchObject({ a: 55000 });
      const whole = await report('day-compare', { ...merkez, day: D, day2: D1 });
      expect(whole.rows.find((x: any) => x.label === 'Net ciro')).toMatchObject({ a: 59000, b: 1000 });
      const side = await report('days-side', { ...merkez, days: `${D1},${D}` });
      expect(side.columns.map((c: any) => c.key)).toEqual(['section', 'label', `d_${D}`, `d_${D1}`]);
      expect(side.rows.find((x: any) => x.label === 'Net ciro')).toMatchObject({ [`d_${D}`]: 59000, [`d_${D1}`]: 1000 });
      expect(side.rows.find((x: any) => x.label === 'Kişi')).toMatchObject({ [`d_${D}`]: 5 });
      await api(A).get('/sales-reports/days-side').query({ days: Array.from({ length: 11 }, (_, i) => dayOf(-i)).join(',') }).expect(400);
    });

    it('kuver: kişi başı ciro, günlük ve aylık', async () => {
      const r = await report('covers', merkez);
      expect(r.rows.find((x: any) => x.period === D)).toMatchObject({ guests: 5, receipts: 2, gross: 40000, perGuest: 8000, perReceipt: 2.5, unknown: 2 });
      const m = await report('covers', { ...merkez, bucket: 'month' });
      expect(m.rows.reduce((a: number, x: any) => a + x.guests, 0)).toBe(5);
      expect(card(m, 'perGuest')).toBe(8000);
    });

    it('masa raporu ve masa geçmişi', async () => {
      const r = await report('tables', merkez);
      expect(r.rows).toEqual([expect.objectContaining({ table: 'B4', section: 'Bahçe', receipts: 2, guests: 5, net: 40000, avgBill: 20000, perGuest: 8000, avgMinutes: 50, turnover: 2 })]);
      expect(card(r, 'none')).toBe(20000);
      const link = r.rows[0]._link;
      expect(link.slug).toBe('table-history');
      const h = await report('table-history', link.params);
      expect(h.rows.map((x: any) => [x.receipt, x.total, x.minutes])).toEqual([['2002', 10000, null], ['2001', 30000, 50]]);
      expect(card(h, 'net')).toBe(40000);
      const all = await report('table-history', merkez);
      expect(all.count).toBe(3);
      expect(all.rows.find((r: { status: string }) => r.status === 'Açık')).toMatchObject({ products: 1, closed: null, minutes: null });
    });

    it('silinen ürünler: liste, atık, kişiye göre', async () => {
      const r = await report('removed', merkez);
      expect(r.count).toBe(2);
      expect(card(r, 'total')).toBe(12000);
      expect(card(r, 'waste')).toBe(9000);
      expect(r.rows.find((x: any) => x.name === 'Çay')).toMatchObject({ total: 3000, waste: false, reason: 'Yanlış girildi', removedBy: 'Ali Garson', receipt: '2001', table: 'B4' });
      expect((await report('removed', { ...merkez, line: 'waste' })).rows.map((x: any) => x.name)).toEqual(['Tost']);
      const by = await report('removed', { ...merkez, groupBy: 'person' });
      expect(by.rows.map((x: any) => [x.label, x.total])).toEqual([['Silen bilgisi yok', 9000], ['Ali Garson', 3000]]);
      const net = (await report('sell-counts', merkez)).rows.find((x: any) => x.label === 'Tost');
      expect(net).toBeUndefined();
    });

    it('eski fişlerde yalnız kaleme veya fişe yazılmış indirimin adını iki raporda da gösterir', async () => {
      const items = [{ ...s1.items[0], discount: 30 }, ...s1.items.slice(1)];
      try {
        await push(merkezKey).send({ sales: [{ ...s1, items }] }).expect(200);
        const first = await report('items', { ...merkez, line: 'discounted' });
        expect(first.rows).toMatchObject([{ discountName: s1.discountName, discount: 3000 }]);
        const named = [{ ...items[0], discountName: 'Deneme indirimi', discountReason: 'Deneme' }, ...items.slice(1)];
        await push(merkezKey).send({ sales: [{ ...s1, discountName: null, discountReason: null, items: named }] }).expect(200);
        for (const [groupBy, label] of [['name', 'Deneme indirimi'], ['reason', 'Deneme']]) {
          const { rows } = await report('discounts', { ...merkez, groupBy });
          expect(rows).toMatchObject([{ label, discount: 3000 }]);
          const link = rows[0]._link;
          const detail = await report(link.slug, { ...merkez, ...link.params });
          expect(detail.totals.discount).toBe(rows[0].discount);
          expect(detail.rows.every((r: { receipt: string }) => r.receipt === s1.receiptNo)).toBe(true);
          expect((await report(link.slug, link.params, B, B)).rows).toHaveLength(0);
        }
        expect((await report('discounts', range, B, B)).rows).toHaveLength(0);
      } finally {
        await push(merkezKey).send({ sales: [s1] }).expect(200);
      }
    });

    it('indirimler ve ikramlar', async () => {
      const d = await report('discounts', merkez);
      expect(d.rows).toEqual([expect.objectContaining({ label: 'Öğrenci', receipts: 1, discount: 3000, before: 33000, rate: 9.1 })]);
      expect((await report('discounts', { ...merkez, groupBy: 'reason' })).rows[0].label).toBe('Kart gösterdi');
      const t = await report('treats', merkez);
      expect(t.rows).toEqual([expect.objectContaining({ label: 'Su', quantity: 1, value: 2000 })]);
      expect((await report('treats', { ...merkez, groupBy: 'staff' })).rows[0].label).toBe('Ali Garson');
    });

    it('personel satış tablosu: garson × kategori ve ürün', async () => {
      const r = await report('staff-matrix', merkez);
      const col = (label: string) => r.columns.find((c: any) => c.label === label).key;
      const ali = r.rows.find((x: any) => x.staff === 'Ali Garson');
      expect(ali).toMatchObject({ [col('Kahve')]: 16000, [col('Tatlı')]: 13000, total: 29000 });
      expect(r.rows[r.rows.length - 1].staff).toBe('Garson bilgisi yok');
      const q = await report('staff-matrix', { ...merkez, groupBy: 'product', measure: 'quantity' });
      expect(q.rows.find((x: any) => x.staff === 'Veli Garson')).toMatchObject({ total: 2 });
    });

    it('dışa aktarma: CSV ve Excel, toplam satırıyla; denetim kaydı', async () => {
      const csv = await api(A).get('/sales-reports/sell-counts/export').query({ ...range, branchId: A.branchId }).expect(200);
      expect(csv.headers['content-type']).toContain('text/csv');
      expect(csv.headers['content-disposition']).toContain(`satis-sell-counts-${D}_${D1}.csv`);
      expect(csv.text).toContain('Ürün;Kod;Kategori;Adet');
      expect(csv.text).toContain('Tutar (TL)');
      // POS-2b: "Menü ek ücreti" sütunu "Menü içinde"den sonra.
      expect(csv.text).toMatch(/Latte;;Kahve;2;0;0;0;160;/);
      expect(csv.text).toMatch(/\r\nToplam;/);
      const xlsx = await api(A).get('/sales-reports/ledger/export').query({ ...range, format: 'xlsx' }).buffer(true).parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      }).expect(200);
      expect(xlsx.headers['content-type']).toContain('spreadsheetml');
      expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe('PK');
      await api(A).get('/sales-reports/ledger/export').query({ format: 'docx' }).expect(400);
      const log = await db.query(`SELECT entity_id FROM audit_logs WHERE account_id = $1 AND action = 'report.exported' AND entity_id LIKE 'sales-%' ORDER BY created_at`, [A.accountId]);
      expect(log.rows.map((x) => x.entity_id)).toEqual(['sales-sell-counts', 'sales-ledger']);
    });

    it('silinen ürünler sebebe ve ürüne göre toplanır; satır mutfağa gidip gitmediğini söyler', async () => {
      const list = await report('removed', merkez);
      expect(list.rows.map((x: any) => [x.name, x.kitchen]).sort()).toEqual([['Tost', true], ['Çay', null]]);
      expect(card(list, 'kitchen')).toBe(1);
      const pick = (r: any) => r.rows.map((x: any) => [x.label, x.count, x.quantity, x.total, x.waste, x.share]);
      expect(pick(await report('removed', { ...merkez, groupBy: 'reason' }))).toEqual([['Sebep girilmemiş', 1, 1, 9000, 9000, 75], ['Yanlış girildi', 1, 1, 3000, 0, 25]]);
      expect(pick(await report('removed', { ...merkez, groupBy: 'product' }))).toEqual([['Tost', 1, 1, 9000, 9000, 75], ['Çay', 1, 1, 3000, 0, 25]]);
    });

    it('"Silinen" üç raporda aynı anlama gelir: atık içinde değildir, yanında ayrı durur', async () => {
      const day = (await report('ledger', merkez)).rows.find((x: any) => x.day === D);
      const ali = (await api(A).get('/sales/breakdown').query({ ...range, ...merkez }).expect(200)).body.staff.find((x: any) => x.name === 'Ali Garson');
      expect([day.removed, day.waste]).toEqual([3000, 9000]);
      expect([ali.removedValue, ali.wasteValue]).toEqual([3000, 9000]);
      // Silinen Ürünler listesi ikisini birlikte gösterir; toplamının adı da bunu söyler.
      const cards = (await report('removed', merkez)).cards.map((x: any) => [x.label, x.value]);
      expect(cards).toEqual([['Kalem', 2], ['Silinen + atık', 12000], ['Atık', 9000], ['Mutfağa gitmişti', 1]]);
    });

    it('kanal raporu: ortalama hesap kanalın cirosunun fiş sayısına bölümüdür', async () => {
      const r = await report('channels', merkez);
      expect(r.rows.map((x: any) => [x.label, x.receipts, x.net, x.share, x.avg])).toEqual([['Salon (masada)', 4, 45000, 75, 11250], ['Paket · komisyonsuz', 1, 15000, 25, 15000]]);
    });

    it('personel özeti: ikram, silinen ve atık fişin garsonuna yazılır', async () => {
      const { staff } = (await api(A).get('/sales/breakdown').query({ ...range, ...merkez }).expect(200)).body;
      const of = (name: string) => staff.find((x: any) => x.name === name);
      expect(of('Ali Garson')).toMatchObject({ net: 30000, share: 50, receipts: 1, avgBasket: 30000, itemsPerReceipt: 4, discount: 3000, treatQty: 1, treatValue: 2000, removedQty: 1, removedValue: 3000, wasteValue: 9000 });
      expect(of('Veli Garson')).toMatchObject({ net: 10000, receipts: 1, treatQty: 0, treatValue: 0, removedQty: 0, removedValue: 0, wasteValue: 0 });
    });

    it('günlük tablo 92 günü açar, 93 günü açmaz', async () => {
      const get = (from: string) => api(A).get('/sales-reports/matrix').query({ ...merkez, dim: 'product', bucket: 'day', from, to: dayOf(0) });
      const r = (await get(dayOf(-91)).expect(200)).body;
      expect(r.columns.filter((c: any) => c.key.startsWith('b_'))).toHaveLength(92);
      expect((await get(dayOf(-92)).expect(400)).body.message).toContain('en fazla 92 gün');
    });

    it("günlük satış Excel'i: her gün kendi sayfasında, yalnız o günün satışıyla", async () => {
      const file = await api(A).get('/sales-reports/matrix/export').query({ ...range, ...merkez, dim: 'product', bucket: 'day', sheets: 'day', format: 'xlsx' }).buffer(true).parse(binary).expect(200);
      const names = [...Buffer.from(unzipSync(new Uint8Array(file.body as Buffer))['xl/workbook.xml']).toString('utf8').matchAll(/<sheet [^>]*?name="([^"]*)"/g)].map((m) => m[1]);
      expect(names).toEqual(['Bütün günler', D, D1]);
      const latte = (n: number) => xlsxRows(file.body as Buffer, n).find((x) => x[0] === 'Latte')?.slice(1);
      expect([latte(1), latte(2), latte(3)]).toEqual([[2, 160, 0], [2, 160], undefined]);
      expect(xlsxRows(file.body as Buffer, 3)).toHaveLength(2);
    });

    it('ödeme karşılaştırma: fiş ve kişi sayısı da kıyaslanır; Excel aynı satırları taşır', async () => {
      const q = { ...merkez, day: D, day2: D1 };
      const r = await report('day-compare', q);
      const of = (label: string) => r.rows.find((x: any) => x.section === 'Toplam' && x.label === label);
      expect(of('Fiş')).toMatchObject({ a: 4, b: 1, diff: 3, change: 300 });
      expect(of('Kişi')).toMatchObject({ a: 5, b: 0, diff: 5, change: null });
      const file = await api(A).get('/sales-reports/day-compare/export').query({ ...q, format: 'xlsx' }).buffer(true).parse(binary).expect(200);
      const rows = xlsxRows(file.body as Buffer);
      expect(rows[0].slice(0, 5)).toEqual(['Bölüm', 'Kalem', D, D1, 'Fark']);
      const line = (section: string, label: string) => rows.find((x) => x[0] === section && x[1] === label)?.slice(2, 5);
      expect(line('Toplam', 'Net ciro')).toEqual([590, 10, 580]);
      expect(line('Toplam', 'Fiş')).toEqual([4, 1, 3]);
      expect(line('Toplam', 'Kişi')).toEqual([5, 0, 5]);
      expect(line('Ödeme tipi', 'Nakit')).toEqual([240, 0, 240]);
      expect(line('Kanal', 'Paket')).toEqual([150, 0, 150]);
    });

    describe('geçmiş yılların satışı', () => {
      const Y = Number(dayOf(0).slice(0, 4));
      const older = `${Y - 2}-06-15`;
      const last = `${Y - 1}-06-15`;
      const lastNext = `${Y - 1}-06-16`;

      beforeAll(async () => {
        const sale = (externalId: string, day: string, total: number, extra: object, treats: number) => ({
          externalId, soldAt: ist(day, '12:00'), total, channel: 'Salon', payments: [{ method: 'Nakit', amount: total }], ...extra,
          items: [{ name: 'Kurabiye', quantity: 1, unitPrice: total, category: 'Deneme' }, ...(treats ? [{ name: 'Lokum', quantity: treats, unitPrice: 15, category: 'Deneme', treat: true }] : [])],
        });
        await push(merkezKey).send({ sales: [
          sale('G1', older, 120, { guestCount: 3 }, 0),
          sale('G2', last, 200, { guestCount: 4 }, 2),
          sale('G3', lastNext, 100, { guestCount: 1 }, 1),
          sale('G4', lastNext, 70, {}, 0),
        ] }).expect(200);
      });

      it('kuver yıla göre toplanır; kişi sayısı girilmemiş fiş kişi başına katılmaz', async () => {
        const r = await report('covers', { ...merkez, bucket: 'year', from: `${Y - 2}-01-01`, to: `${Y - 1}-06-30` });
        expect(r.rows.map((x: any) => [x.period, x.guests, x.receipts, x.gross, x.perGuest, x.unknown])).toEqual([[String(Y - 1), 5, 2, 30000, 6000, 1], [String(Y - 2), 3, 1, 12000, 4000, 0]]);
      });

      it('ödeme tipleri hafta, ay ve yıl görünümünde 1830 günü, gün görünümünde 731 günü aşmaz; uzun günlükte günler satır olur', async () => {
        const get = (from: string, bucket = 'year') => api(A).get('/sales-reports/matrix').query({ ...merkez, dim: 'payment', bucket, from, to: dayOf(0) });
        const r = (await get(dayOf(-1829)).expect(200)).body;
        expect(r.rows.find((x: any) => x.label === 'Nakit')).toMatchObject({ [`b_${Y - 2}`]: 12000, [`b_${Y - 1}`]: expect.any(Number) });
        for (const [bucket, days] of [['week', 1830], ['month', 1830], ['year', 1830], ['day', 731]] as const) {
          await get(dayOf(1 - days), bucket).expect(200);
          expect((await get(dayOf(-days), bucket).expect(400)).body.message).toContain(`en fazla ${days} gün`);
        }
        const short = (await get(dayOf(-91), 'day').expect(200)).body;
        expect([short.columns[0].key, short.columns.length]).toEqual(['label', 94]);
        const long = (await get(dayOf(-92), 'day').expect(200)).body;
        expect([long.columns[0].key, long.rows.length, long.columns.at(-1).key]).toEqual(['day', 93, 'total']);
        expect(long.columns.slice(1, -1).map((c: any) => c.label).sort()).toEqual(short.rows.map((r: any) => r.label).sort());
        // Hem satır hem sütun toplamı aynı tutarı verir.
        expect(long.rows.reduce((n: number, r: any) => n + r.total, 0)).toBe(long.totals.total);
        expect(long.columns.slice(1, -1).reduce((n: number, c: any) => n + long.totals[c.key], 0)).toBe(long.totals.total);
        expect(long.totals.total).toBe(long.cards.find((c: any) => c.key === 'total').value);
        // Sütun anahtarı ödeme tipidir; seçim uzun ve kısa aralıkta, arka planda da tanınır.
        expect(long.columns.some((c: any) => c.key === 'm_Nakit')).toBe(true);
        const csv = async (columns: string, from: string) => (await api(A).get('/sales-reports/matrix/export').query({ ...merkez, dim: 'payment', bucket: 'day', format: 'csv', columns, from, to: dayOf(0) }).expect(200)).text;
        expect((await csv('day,m_Nakit', dayOf(-92))).split('\n')[0]).toMatch(/İş günü;Nakit \(TL\)\s*$/);
        expect(await csv('label,total', dayOf(-92))).toContain('Nakit');
        expect(await csv('day,m_Nakit', dayOf(-10))).toContain('Nakit');
        await api(A).get('/sales-reports/matrix/export').query({ ...merkez, dim: 'payment', bucket: 'day', format: 'csv', columns: 'yok', from: dayOf(-92), to: dayOf(0) }).expect(400);
        // Gün başına sayfalı Excel üç ayı geçmez.
        await api(A).get('/sales-reports/matrix/export').query({ ...merkez, dim: 'payment', bucket: 'day', format: 'xlsx', sheets: 'day', from: dayOf(-92), to: dayOf(0) }).expect(400);
      });

      it('günlük kuver iki yılı açar', async () => {
        const get = (from: string) => api(A).get('/sales-reports/covers').query({ ...merkez, bucket: 'day', from, to: dayOf(0) });
        await get(dayOf(-730)).expect(200);
        expect((await get(dayOf(-731)).expect(400)).body.message).toContain('en fazla 731 gün');
      });

      it('ikram güne göre: her iş günü ayrı satır, yeni gün üstte, pay toplamdan', async () => {
        const r = await report('treats', { ...merkez, groupBy: 'day', from: last, to: lastNext });
        expect(r.rows.map((x: any) => [x.label, x.quantity, x.value, x.receipts, x.share])).toEqual([[lastNext, 1, 1500, 1, 33.3], [last, 2, 3000, 1, 66.7]]);
        expect(r.totals).toMatchObject({ quantity: 3, value: 4500 });
      });
    });
  });

  describe('ürün rapor grupları', () => {
    let groupId: string;

    it('kurulur, ürün raporlarında süzgeç ve gruplama olur', async () => {
      const products = (await api(A).get('/sales-report-groups/products').query({ q: 'la' }).expect(200)).body;
      expect(products.map((p: any) => p.name)).toEqual(['Latte']);
      await api(A).post('/sales-report-groups').send({ name: ' ', items: [] }).expect(400);
      const g = (await api(A).post('/sales-report-groups').send({ name: 'Sıcaklar', accountingCode: '600.01', items: [{ name: 'Latte' }, { name: 'latte ' }, { name: 'Çay' }] }).expect(201)).body;
      groupId = g.id;
      expect(g).toMatchObject({ name: 'Sıcaklar', accountingCode: '600.01', archived: false });
      expect(g.items.map((i: any) => i.name)).toEqual(['Çay', 'Latte']);
      await api(A).post('/sales-report-groups').send({ name: 'sıcaklar', items: [] }).expect(409);
      const filtered = await report('sell-counts', { branchId: A.branchId, groupId });
      expect(filtered.rows.map((x: any) => x.label).sort()).toEqual(['Latte', 'Çay']);
      const grouped = await report('sell-counts', { branchId: A.branchId, groupBy: 'group' });
      expect(grouped.rows.find((x: any) => x.label === 'Sıcaklar')).toMatchObject({ revenue: 20000, products: 2 });
      expect(grouped.rows.find((x: any) => x.label === 'Grupsuz').revenue).toBe(39000);
      const acc = await report('sell-counts', { branchId: A.branchId, groupBy: 'accounting' });
      expect(acc.rows.map((x: any) => x.label).sort()).toEqual(['600.01', 'Kodsuz']);
      expect((await report('matrix', { branchId: A.branchId, dim: 'product', bucket: 'day', groupId })).rows.map((x: any) => x.label).sort()).toEqual(['Latte', 'Çay']);
      expect((await api(A).get('/sales-reports/options').query(range).expect(200)).body.groups).toEqual([expect.objectContaining({ id: groupId, name: 'Sıcaklar' })]);
    });

    it('düzenlenir, arşivlenir, geri alınır; yetkisiz ve başka hesap değiştiremez', async () => {
      const u = (await api(A).patch(`/sales-report-groups/${groupId}`).send({ name: 'Sıcak içecekler', items: [{ name: 'Latte' }] }).expect(200)).body;
      expect(u.items.map((i: any) => i.name)).toEqual(['Latte']);
      await api({ token: mgrToken }).patch(`/sales-report-groups/${groupId}`).send({ name: 'X', items: [] }).expect(403);
      await api(B, B).patch(`/sales-report-groups/${groupId}`).send({ name: 'X', items: [] }).expect(404);
      await api(B, B).delete(`/sales-report-groups/${groupId}`).expect(404);
      expect((await api(B, B).get('/sales-report-groups').expect(200)).body.groups).toEqual([]);
      const seen = (await api({ token: mgrToken }).get('/sales-report-groups').expect(200)).body;
      expect(seen).toMatchObject({ canManage: false });
      expect(seen.groups).toHaveLength(1);
      await api(A).delete(`/sales-report-groups/${groupId}`).expect(200);
      expect((await api(A).get('/sales-report-groups').expect(200)).body.groups).toEqual([]);
      expect((await api(A).get('/sales-report-groups').query({ archived: 'true' }).expect(200)).body.groups).toHaveLength(1);
      expect((await report('sell-counts', { branchId: A.branchId, groupBy: 'group' })).rows.map((x: any) => x.label)).toEqual(['Grupsuz']);
      await api(A).patch(`/sales-report-groups/${groupId}`).send({ name: 'Y', items: [] }).expect(400);
      await api(A).post(`/sales-report-groups/${groupId}/restore`).expect(200);
      expect((await api(A).get('/sales-report-groups').expect(200)).body.groups).toHaveLength(1);
      const acts = await db.query(`SELECT action FROM audit_logs WHERE account_id = $1 AND action LIKE 'sales.report_group_%' ORDER BY created_at`, [A.accountId]);
      expect(acts.rows.map((x) => x.action)).toEqual(['sales.report_group_created', 'sales.report_group_updated', 'sales.report_group_archived', 'sales.report_group_restored']);
    });
  });

  describe('yalıtım ve kapsam', () => {
    const query = (slug: string) => (slug === 'ledger-day' ? { ...range, day: D } : slug === 'day-compare' ? { day: D, day2: D1 } : slug === 'days-side' ? { days: `${D},${D1}` } : range);

    // Biri her şubede, biri yalnız Merkez'de geçerli: müdür ikincisini görmemeli.
    beforeAll(() =>
      db.query(
        `INSERT INTO pos_promotions (id, account_id, business_id, name, effect_type, branch_ids, created_at, updated_at)
         VALUES (gen_random_uuid(), $1, $2, 'Hafta içi', 'PERCENT', '{}', $4::date, now()), (gen_random_uuid(), $1, $2, 'Merkez Latte günü', 'PERCENT', ARRAY[$3::uuid], $4::date, now())`,
        [A.accountId, A.businessId, A.branchId, D],
      ),
    );

    // POS-2 seçenek raporları satış ekranı verisi ister; yalıtımları test/pos-options.e2e-spec.ts'te.
    it.each([...DEPTH_REPORTS].filter((s) => !['option-sales', 'product-options', 'set-components', 'option-groups'].includes(s)))('%s: başka hesap hiçbir şey görmez, şube müdürü yalnızca kendi şubesini görür', async (slug) => {
      const mine = (await api(A).get(`/sales-reports/${slug}`).query(query(slug)).expect(200)).body;
      expect(mine.rows.length).toBeGreaterThan(0);

      const other = (await api(B, B).get(`/sales-reports/${slug}`).query(query(slug)).expect(200)).body;
      const text = JSON.stringify(other);
      // Öbür hesabın kendi şubesinin adı da "Merkez"; şube cirolarında sıfırlarla görünür.
      for (const leak of ['Latte', 'Derin Kafe', 'Kadıköy', 'Banka A', 'Ali Garson', 'B4', 'Menemen']) expect(text).not.toContain(leak);
      if (slug === 'branches') expect(other.rows).toEqual([expect.objectContaining({ business: 'Öbür Hesap', net: 0, receipts: 0 })]);
      else if (slug === 'day-compare' || slug === 'days-side') expect(other.rows.every((r: any) => Object.entries(r).every(([k, v]) => k.startsWith('_') || typeof v !== 'number' || v === 0))).toBe(true);
      else expect(other.rows).toEqual([]);
      await api(B, B).get(`/sales-reports/${slug}`).query({ ...query(slug), branchId: A.branchId }).expect(404);
      await api(B, B).get(`/sales-reports/${slug}/export`).query({ ...query(slug), branchId: A.branchId }).expect(404);

      const m = (await api({ token: mgrToken }).get(`/sales-reports/${slug}`).query(query(slug)).expect(200)).body;
      const seen = JSON.stringify(m);
      for (const leak of ['Latte', 'Merkez', 'Banka A', 'Ali Garson', 'Bahçe', 'Pizza']) expect(seen).not.toContain(leak);
      await api({ token: mgrToken }).get(`/sales-reports/${slug}`).query({ ...query(slug), branchId: A.branchId }).expect(403);
      await api({ token: mgrToken }).get(`/sales-reports/${slug}/export`).query({ ...query(slug), branchId: A.branchId }).expect(403);
    });

    it('şube müdürü kendi şubesinin rakamlarını görür; seçenekler ve iş günü kuralı da kapsamla sınırlı', async () => {
      const b = await report('branches', {}, { token: mgrToken });
      expect(b.rows.map((x: any) => [x.branch, x.net])).toEqual([['Kadıköy', 62000]]);
      const o = (await api({ token: mgrToken }).get('/sales-reports/options').query(range).expect(200)).body;
      expect(o.categories).toEqual(['Kategorisiz', 'Yemek']);
      expect(o.devices).toEqual([]);
      const rules = (await api({ token: mgrToken }).get('/sales-reports/day-rule').expect(200)).body;
      expect(rules.map((x: any) => x.branchName)).toEqual(['Kadıköy']);
      expect(rules[0].canManage).toBe(false);
      expect((await api(B, B).get('/sales-reports/options').query(range).expect(200)).body).toMatchObject({ categories: [], staff: [], tables: [], groups: [] });
      expect((await api({ token: mgrToken }).get('/sales-report-groups/products').expect(200)).body.map((p: any) => p.name).sort()).toEqual(['Ayran', 'Kahvaltı', 'Menemen']);
    });

    it('yeni tablolar satır düzeyinde yalıtılmıştır', async () => {
      for (const t of ['sale_removed_items', 'sale_void_payments', 'sale_price_changes', 'product_report_groups', 'product_report_group_items']) {
        const r = await db.query(`SELECT relrowsecurity AS on, relforcerowsecurity AS forced FROM pg_class WHERE relname = $1`, [t]);
        expect(r.rows[0]).toEqual({ on: true, forced: true });
        const n = await db.query(`SELECT count(*)::int AS n FROM ${t} WHERE account_id = $1`, [B.accountId]);
        expect(n.rows[0].n).toBe(0);
      }
    });

    it('satış modülü kapalıyken bütün uçlar 403 MODULE_DISABLED döner', async () => {
      await api(A).put('/modules/SALES').send({ enabled: false }).expect(200);
      const disabled = (res: request.Response) => {
        expect(res.status).toBe(403);
        expect(res.body).toMatchObject({ code: 'MODULE_DISABLED', module: 'SALES' });
      };
      for (const slug of DEPTH_REPORTS) {
        disabled(await api(A).get(`/sales-reports/${slug}`).query(query(slug)));
        disabled(await api(A).get(`/sales-reports/${slug}/export`).query(query(slug)));
      }
      disabled(await api(A).get('/sales-reports'));
      disabled(await api(A).get('/sales-reports/options'));
      disabled(await api(A).get('/sales-reports/day-rule'));
      disabled(await api(A).put(`/sales-reports/day-rule/${A.branchId}`).send({ cutoffHour: 5 }));
      disabled(await api(A).get('/sales-report-groups'));
      disabled(await api(A).get('/sales-report-groups/products'));
      disabled(await api(A).post('/sales-report-groups').send({ name: 'Kapalı', items: [] }));
      await api(A).put('/modules/SALES').send({ enabled: true }).expect(200);
      await api(A).get('/sales-reports/ledger').query(range).expect(200);
    });
  });
});
