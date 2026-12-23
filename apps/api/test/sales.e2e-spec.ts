/**
 * Satışlar: kaynaklar, dosya içe aktarma, kasa bağlantısı anahtarı,
 * raporlar, yetki kapsamı ve hesaplar arası ayrım.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const DAY = 86_400_000;
/** Bugünden n gün önce/sonra, verilen UTC saatinde (ISO, Z ile). */
const at = (days: number, hour: number, minute = 0) => {
  const d = new Date(Date.now() + days * DAY);
  d.setUTCHours(hour, minute, 0, 0);
  return d.toISOString();
};
const dayOf = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);

interface Person {
  token: string;
  membershipId: string;
}

describe('satışlar', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let mgr: Person;
  let staff: Person;
  let fileSourceId: string;
  let apiSourceId: string;
  let apiKey: string;
  let apiKeyId: string;
  let firstImportId: string;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const push = (key: string) => request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key}`);

  async function invite(roleName: string, units: object[], name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('satis'), roleId: role.id, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  const yesterday = dayOf(-1);
  const fileRows = [
    ['Fiş No', 'Tarih', 'Tutar', 'Ödeme', 'Durum'],
    ['F1', `${yesterday} 12:30`, '100,00', 'Nakit', ''],
    ['F2', `${yesterday} 13:30`, '50,00', 'Kredi Kartı', ''],
    ['F3', `${yesterday} 14:00`, '-20,00', 'Nakit', ''],
    ['F4', `${yesterday} 15:00`, '30,00', 'Nakit', 'İptal'],
    ['F5', 'dün', '10,00', 'Nakit', ''],
  ];
  const mapping = {
    rowMode: 'RECEIPT',
    dateOrder: 'DMY',
    decimalSeparator: ',',
    columns: { externalId: 'Fiş No', date: 'Tarih', total: 'Tutar', payment: 'Ödeme', status: 'Durum' },
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Satış Kafe');
    B = await signup(app, 'Başka Hesap');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    mgr = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Merkez');
    staff = await invite('Personel', [{ branchId: A.branchId }], 'Personel Merkez');
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  describe('dosyadan içe aktarma', () => {
    it('kaynak oluşturulur; eşleme yoksa önizleme eşleme ister', async () => {
      const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: 'Kasa dışa aktarımı', kind: 'FILE', branchId: kadikoyId }).expect(201);
      fileSourceId = src.body.id;
      const res = await api(A).post(`/sales-sources/${fileSourceId}/preview`).send({ fileName: 'satis.csv', rows: fileRows }).expect(400);
      expect(res.body.message).toMatch(/eşleme/);
      const fields = await api(A).get('/sales-sources/fields').expect(200);
      expect(fields.body.map((f: any) => f.key)).toContain('externalId');
    });

    it('önizleme yazmadan sayar ve hataları gösterir', async () => {
      const res = await api(A).post(`/sales-sources/${fileSourceId}/preview`).send({ fileName: 'satis.csv', rows: fileRows, mapping }).expect(200);
      expect(res.body).toMatchObject({ rowCount: 5, receiptCount: 4, newCount: 4, duplicateCount: 0, errorCount: 1, netTotal: 13000, cancelledCount: 1, returnCount: 1 });
      expect(res.body.errors[0]).toMatchObject({ row: 6, message: expect.stringContaining('tarih okunamadı') });
      expect(res.body.sample[1]).toMatchObject({ externalId: 'F2', paymentMethod: 'CARD', branchName: 'Kadıköy', duplicate: false });
      const list = await api(A).get('/sales?kind=ALL').expect(200);
      expect(list.body.total).toBe(0);
    });

    it('eşlemede olmayan sütun reddedilir', async () => {
      const bad = { ...mapping, columns: { ...mapping.columns, total: 'Toplam' } };
      const res = await api(A).post(`/sales-sources/${fileSourceId}/preview`).send({ fileName: 'satis.csv', rows: fileRows, mapping: bad }).expect(400);
      expect(res.body.code).toBe('MAPPING_INVALID');
    });

    it('içe aktarır, eşlemeyi kaydeder; aynı dosya ikinci kez gelince fişler atlanır', async () => {
      const first = await api(A).post(`/sales-sources/${fileSourceId}/imports`).send({ fileName: 'satis.csv', rows: fileRows, mapping }).expect(201);
      expect(first.body).toMatchObject({ createdCount: 4, duplicateCount: 0, errorCount: 1 });
      firstImportId = first.body.importId;
      // İkinci kez: eşleme verilmeden, kayıtlı eşlemeyle.
      const again = await api(A).post(`/sales-sources/${fileSourceId}/imports`).send({ fileName: 'satis-tekrar.csv', rows: fileRows }).expect(201);
      expect(again.body).toMatchObject({ createdCount: 0, duplicateCount: 4 });
      const imports = await api(A).get(`/sales-sources/${fileSourceId}/imports`).expect(200);
      expect(imports.body.map((i: any) => i.createdCount)).toEqual([0, 4]);
      const sources = await api(A).get('/sales-sources').expect(200);
      expect(sources.body.find((s: any) => s.id === fileSourceId)).toMatchObject({ salesCount: 4, branchName: 'Kadıköy', mapping: { rowMode: 'RECEIPT' } });
    });
    it('büyük dosya (5.000 fiş) tek seferde içe aktarılır', async () => {
      const src = await api(B, B).post('/sales-sources').send({ businessId: B.businessId, name: 'Büyük dosya', kind: 'FILE', branchId: B.branchId }).expect(201);
      const rows: (string | number)[][] = [['Fiş No', 'Tarih', 'Tutar', 'Ödeme', 'Durum']];
      for (let i = 0; i < 5000; i++) rows.push([`G${i}`, `${dayOf(-100)} 12:00`, 10, 'Nakit', '']);
      const res = await api(B, B).post(`/sales-sources/${src.body.id}/imports`).send({ fileName: 'buyuk.xlsx', rows, mapping }).expect(201);
      expect(res.body).toMatchObject({ createdCount: 5000, errorCount: 0 });
    });
  });

  describe('kasa bağlantısı', () => {
    it('anahtar bir kez gösterilir, yalnızca özeti saklanır', async () => {
      const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: 'Kasa bağlantısı', kind: 'API' }).expect(201);
      apiSourceId = src.body.id;
      const key = await api(A).post(`/sales-sources/${apiSourceId}/keys`).send({ branchId: A.branchId, name: 'Merkez kasa' }).expect(201);
      apiKey = key.body.key;
      apiKeyId = key.body.id;
      expect(apiKey).toMatch(/^ikp_[A-Za-z0-9_-]{40,}$/);
      expect(apiKey.startsWith(key.body.prefix)).toBe(true);
      const stored = await db.query('SELECT key_hash FROM sales_api_keys WHERE id = $1', [apiKeyId]);
      expect(stored.rows[0].key_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(stored.rows[0].key_hash).not.toContain(apiKey.slice(4, 20));
      const list = await api(A).get('/sales-sources').expect(200);
      expect(JSON.stringify(list.body)).not.toContain(apiKey);
    });

    it('anahtarsız ya da yanlış anahtarla 401', async () => {
      await request(app.getHttpServer()).post('/integrations/sales').send({ sales: [{ externalId: 'x', soldAt: at(-1, 9), total: 1 }] }).expect(401);
      await push('ikp_yanlis-anahtar').send({ sales: [{ externalId: 'x', soldAt: at(-1, 9), total: 1 }] }).expect(401);
    });

    it('bağlantı testi şubeyi söyler', async () => {
      const me = await request(app.getHttpServer()).get('/integrations/sales/me').set('Authorization', `Bearer ${apiKey}`).expect(200);
      expect(me.body.branch.id).toBe(A.branchId);
      expect(me.body.business.name).toBe('Satış Kafe');
    });

    it('satış alır; aynı fiş yeniden gelince günceller (iptal)', async () => {
      const sale = (id: string, soldAt: string, total: number, extra: object = {}) => ({ externalId: id, soldAt, total, ...extra });
      const res = await push(apiKey)
        .send({
          sales: [
            sale('P1', at(-1, 9), 200, {
              items: [
                { name: 'Latte', quantity: 2, unitPrice: 50, category: 'Kahve' },
                { name: 'Kek', quantity: 1, unitPrice: 100, category: 'Tatlı' },
              ],
              payments: [{ method: 'Multinet', amount: 200 }],
            }),
            sale('P2', at(-1, 10), 80, { items: [{ name: 'Latte', quantity: 1, unitPrice: 80 }], payments: [{ method: 'CARD', amount: 80 }] }),
            sale('P0', at(-40, 10), 100),
          ],
        })
        .expect(200);
      expect(res.body).toEqual({ received: 3, created: 3, updated: 0 });
      const again = await push(apiKey).send({ sales: [sale('P2', at(-1, 10), 80, { status: 'CANCELLED', items: [{ name: 'Latte', quantity: 1, unitPrice: 80 }] })] }).expect(200);
      expect(again.body).toEqual({ received: 1, created: 0, updated: 1 });
      const list = await api(A).get('/sales?kind=CANCELLED').expect(200);
      expect(list.body.rows.map((r: any) => r.externalId).sort()).toEqual(['F4', 'P2']);
      const p2 = list.body.rows.find((r: any) => r.externalId === 'P2');
      expect(p2).toMatchObject({ status: 'CANCELLED', total: 8000, itemCount: 1, payments: [] });
      expect(p2.cancelledAt).toBeTruthy();
    });

    it('saat dilimi olmayan tarih ve bozuk gövde reddedilir', async () => {
      await push(apiKey).send({ sales: [{ externalId: 'Z', soldAt: '2026-12-11T10:00:00', total: 1 }] }).expect(400);
      await push(apiKey).send({ sales: [{ externalId: 'Z', soldAt: at(-1, 9), total: 'çok' }] }).expect(400);
    });
  });

  describe('raporlar', () => {
    it('ciro, ödeme tipleri, ürünler ve önceki dönemle karşılaştırma', async () => {
      const res = await api(A).get('/sales/summary?compare=previous').expect(200);
      const b = res.body;
      expect(b.totals).toEqual({ gross: 35000, returns: 2000, net: 33000, receipts: 3, avgBasket: 11667, discount: 0, cancelledCount: 2, cancelledTotal: 11000, returnCount: 1 });
      expect(b.compare.totals.net).toBe(10000);
      expect(b.compare.change.net).toBe(230);
      expect(b.branches.map((r: any) => [r.branchName, r.net])).toEqual([
        [expect.any(String), 20000],
        ['Kadıköy', 13000],
      ]);
      expect(b.branches[0]).toMatchObject({ previousNet: 10000, change: 100 });
      expect(b.businesses).toEqual([expect.objectContaining({ businessName: 'Satış Kafe', net: 33000 })]);
      expect(b.days).toHaveLength(30);
      expect(b.days.reduce((s: number, d: any) => s + d.net, 0)).toBe(33000);
      expect(b.hours).toHaveLength(24);
      expect(b.hours.reduce((s: number, h: any) => s + h.net, 0)).toBe(33000);
      const pay = Object.fromEntries(b.payments.map((p: any) => [p.method, p.amount]));
      expect(pay).toEqual({ MEAL_CARD: 20000, CASH: 8000, CARD: 5000 });
      expect(b.products.slice(0, 2)).toEqual([
        expect.objectContaining({ name: 'Latte', quantity: 2, revenue: 10000 }),
        expect.objectContaining({ name: 'Kek', quantity: 1, revenue: 10000 }),
      ]);
      expect(b.categories.map((c: any) => c.category).sort()).toEqual(['Kahve', 'Tatlı']);
    });

    it('şube ve dönem filtresi', async () => {
      const one = await api(A).get(`/sales/summary?branchId=${kadikoyId}`).expect(200);
      expect(one.body.totals.net).toBe(13000);
      const old = await api(A).get(`/sales/summary?from=${dayOf(-45)}&to=${dayOf(-35)}`).expect(200);
      expect(old.body.totals).toMatchObject({ net: 10000, receipts: 1 });
      expect(old.body.days).toHaveLength(11);
    });

    it('CSV indirilir ve işlem kaydına düşer', async () => {
      const res = await api(A).get('/sales/export?table=branches').expect(200);
      expect(res.headers['content-type']).toContain('text/csv');
      expect(res.text).toContain('Net ciro (TL)');
      expect(res.text).toContain('Kadıköy;150;20;130;2;75;');
      const products = await api(A).get('/sales/export?table=products').expect(200);
      expect(products.text).toContain('Latte');
      const logs = await db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE account_id = $1 AND action = 'report.exported'`, [A.accountId]);
      expect(logs.rows[0].n).toBe(2);
    });

    it('fiş ayrıntısı', async () => {
      const list = await api(A).get('/sales?kind=ALL&limit=10').expect(200);
      const p1 = list.body.rows.find((r: any) => r.externalId === 'P1');
      // Eşleme satırı sonradan günceller ve veritabanı onu tabloda başka yere taşıyabilir; burada taşınma zorlanır.
      await db.query(`WITH tasinan AS (DELETE FROM sale_items WHERE sale_id = $1 AND name = 'Latte' RETURNING *)
        INSERT INTO sale_items SELECT * FROM tasinan`, [p1.id]);
      const detail = await api(A).get(`/sales/${p1.id}`).expect(200);
      expect(detail.body.items).toEqual([
        expect.objectContaining({ name: 'Latte', quantity: 2, unitPrice: 5000, total: 10000 }),
        expect.objectContaining({ name: 'Kek', quantity: 1, total: 10000 }),
      ]);
      expect(detail.body.payments).toEqual([{ method: 'MEAL_CARD', label: 'Multinet', amount: 20000 }]);
    });
  });

  describe('yetki ve ayrım', () => {
    it('şube müdürü yalnızca kendi şubesinin satışlarını görür, kaynakları yönetemez', async () => {
      const res = await api(mgr).get('/sales/summary').expect(200);
      expect(res.body.totals).toMatchObject({ gross: 20000, receipts: 1 });
      expect(res.body.branches.map((r: any) => r.branchId)).toEqual([A.branchId]);
      await api(mgr).get(`/sales/summary?branchId=${kadikoyId}`).expect(403);
      await api(mgr).get('/sales-sources').expect(403);
      const list = await api(mgr).get('/sales?kind=ALL').expect(200);
      expect(list.body.rows.every((r: any) => r.branchId === A.branchId)).toBe(true);
      const kadikoySale = (await api(A).get(`/sales?branchId=${kadikoyId}`).expect(200)).body.rows[0];
      await api(mgr).get(`/sales/${kadikoySale.id}`).expect(403);
    });

    it('personel satışları göremez', async () => {
      await api(staff).get('/sales/summary').expect(403);
      await api(staff).get('/sales').expect(403);
    });

    it('başka hesap A’nın satışlarını, kaynaklarını ve içe aktarımlarını göremez', async () => {
      const res = await api(B, B).get('/sales/summary').expect(200);
      expect(res.body.totals.gross).toBe(0); // B'nin büyük dosyası 100 gün önce
      const aSale = (await api(A).get('/sales?kind=ALL').expect(200)).body.rows[0];
      await api(B, B).get(`/sales/${aSale.id}`).expect(404);
      await api(B, B).get(`/sales-sources/${fileSourceId}/imports`).expect(404);
      await api(B, B).post(`/sales-sources/imports/${firstImportId}/undo`).expect(404);
      await api(B, B).post(`/sales-sources/${apiSourceId}/keys`).send({ branchId: B.branchId, name: 'x' }).expect(404);
      await api(B, B).get(`/sales/summary?branchId=${A.branchId}`).expect(404);
      const bSources = (await api(B, B).get('/sales-sources').expect(200)).body;
      expect(bSources.every((x: any) => x.businessId === B.businessId)).toBe(true);
    });

    it('uygulama rolü veritabanında başka hesabın satış satırlarını okuyamaz', async () => {
      const appDb = new Client({ connectionString: testEnv().appUrl });
      await appDb.connect();
      try {
        await appDb.query('BEGIN');
        await appDb.query(`SELECT set_config('app.account_id', $1, true)`, [B.accountId]);
        for (const t of ['sales', 'sale_items', 'sale_payments', 'sales_sources', 'sales_api_keys', 'sales_imports']) {
          const r = await appDb.query(`SELECT count(*)::int AS n FROM ${t} WHERE account_id = $1`, [A.accountId]);
          expect([t, r.rows[0].n]).toEqual([t, 0]);
        }
        await appDb.query('ROLLBACK');
      } finally {
        await appDb.end();
      }
    });
  });

  describe('iptal ve geri alma', () => {
    it('içe aktarma geri alınınca o dosyanın satışları silinir', async () => {
      const res = await api(A).post(`/sales-sources/imports/${firstImportId}/undo`).expect(200);
      expect(res.body).toEqual({ removed: 4 });
      const sum = await api(A).get(`/sales/summary?branchId=${kadikoyId}`).expect(200);
      expect(sum.body.totals.gross).toBe(0);
      const again = await api(A).post(`/sales-sources/imports/${firstImportId}/undo`).expect(200);
      expect(again.body).toEqual({ removed: 0 });
    });

    it('iptal edilen anahtar artık kabul edilmez', async () => {
      await api(A).delete(`/sales-sources/${apiSourceId}/keys/${apiKeyId}`).expect(200);
      await push(apiKey).send({ sales: [{ externalId: 'P9', soldAt: at(-1, 9), total: 1 }] }).expect(401);
    });

    it('kaynak kapatılınca anahtarları da kapanır; satışlar raporda kalır', async () => {
      const key = await api(A).post(`/sales-sources/${apiSourceId}/keys`).send({ branchId: A.branchId, name: 'Yedek kasa' }).expect(201);
      await push(key.body.key).send({ sales: [{ externalId: 'P10', soldAt: at(-1, 11), total: 5 }] }).expect(200);
      await api(A).delete(`/sales-sources/${apiSourceId}`).expect(200);
      await push(key.body.key).send({ sales: [{ externalId: 'P11', soldAt: at(-1, 11), total: 5 }] }).expect(401);
      const sum = await api(A).get(`/sales/summary?branchId=${A.branchId}`).expect(200);
      expect(sum.body.totals.gross).toBe(20500);
    });

    it('salt okunur hesap kasa satışı kabul etmez', async () => {
      const src = await api(B, B).post('/sales-sources').send({ businessId: B.businessId, name: 'Kasa', kind: 'API' }).expect(201);
      const key = await api(B, B).post(`/sales-sources/${src.body.id}/keys`).send({ branchId: B.branchId, name: 'Kasa 1' }).expect(201);
      await push(key.body.key).send({ sales: [{ externalId: 'B1', soldAt: at(-1, 9), total: 10 }] }).expect(200);
      await db.query(`UPDATE accounts SET status = 'READ_ONLY' WHERE id = $1`, [B.accountId]);
      const res = await push(key.body.key).send({ sales: [{ externalId: 'B2', soldAt: at(-1, 9), total: 10 }] }).expect(403);
      expect(res.body.code).toBe('ACCOUNT_READ_ONLY');
      // Raporlar okunmaya devam eder.
      const sum = await api(B, B).get('/sales/summary').expect(200);
      expect(sum.body.totals.gross).toBe(1000);
    });
  });
});
