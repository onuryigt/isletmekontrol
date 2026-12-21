/**
 * k5-kapanis 6 (A1 e-Adisyon): seçili kapanmış adisyonların PDF'i (tek,
 * birleşik, zip) ve SAP toplu kayıt şablonu (Excel). XML ucundaki desen:
 * seçili `ids`, kapsam dışı 403, yalnız COMPLETED, atlanan `X-Skipped`.
 * SAP dışa aktarımı muhasebe yevmiyesi gibi FINANCE_VIEW de ister.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

jest.setTimeout(180_000);

const TZ = 'Europe/Istanbul';
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

const binary = (res: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};
const pageCount = (pdf: Buffer) => (pdf.toString('latin1').match(/\/Type \/Page[^s]/g) ?? []).length;

describe('k5-adisyon: e-Adisyon PDF ve SAP Excel', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let salesOnly: { token: string };
  let ids: string[];
  const api = (x: { token: string }, acc: SignedUp = A) => as(app, x.token, acc.accountId);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Adisyon Kafe');
    B = await signup(app, 'Komşu Kafe');
    for (const x of [A, B]) await api(x, x).put('/modules/FINANCE').send({ enabled: true }).expect(200);

    const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: 'Kasa K5', kind: 'API' }).expect(201);
    const key = await api(A).post(`/sales-sources/${src.body.id}/keys`).send({ branchId: A.branchId, name: 'Kasa 1' }).expect(201);
    const soldAt = new Date(`${TODAY}T09:00:00+03:00`).toISOString();
    await request(app.getHttpServer())
      .post('/integrations/sales')
      .set('Authorization', `Bearer ${key.body.key}`)
      .send({
        sales: [
          { externalId: 'k5-1', receiptNo: 'K5-1', soldAt, total: 130, table: 'Masa 4', items: [{ name: 'Çay & Simit', quantity: 2, unitPrice: 50, total: 100, taxRate: 10 }, { name: 'Su', quantity: 1, unitPrice: 30, total: 30, taxRate: 20 }], payments: [{ method: 'CASH', amount: 100 }, { method: 'CARD', amount: 30 }] },
          { externalId: 'k5-2', receiptNo: 'K5-2', soldAt, total: 60, items: [{ name: 'Tost', quantity: 1, unitPrice: 60, total: 60, taxRate: 10 }], payments: [{ method: 'CARD', amount: 60 }] },
          { externalId: 'k5-3', receiptNo: 'K5-3', soldAt, total: 40, status: 'CANCELLED', items: [{ name: 'Su', quantity: 1, unitPrice: 40, total: 40, taxRate: 20 }], payments: [{ method: 'CASH', amount: 40 }] },
        ],
      })
      .expect(200);
    ids = (await db.query(`SELECT id FROM sales WHERE account_id = $1 AND external_id IN ('k5-1','k5-2','k5-3') ORDER BY external_id`, [A.accountId])).rows.map((r) => r.id as string);
    expect(ids).toHaveLength(3);

    // Satışı görür ama finansı görmez: SAP aktarımı kapalı, PDF açık.
    await api(A).post('/roles').send({ name: 'Yalnız satış', permissions: [{ permission: 'SALES_VIEW', scope: 'BRANCH' }] }).expect(201);
    const roles = await api(A).get('/roles').expect(200);
    const roleId = roles.body.find((r: { name: string }) => r.name === 'Yalnız satış').id;
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('k5a'), roleId, units: [{ branchId: A.branchId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: 'Satış Gören', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    salesOnly = { token: acc.body.accessToken };
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('6a: tek adisyon tek PDF; birden çoğu birleşik PDF ya da zip; iptal atlanır', async () => {
    const one = await api(A).post('/sales/receipts/e-adisyon/pdf').send({ ids: [ids[0]] }).buffer(true).parse(binary).expect(200);
    expect(one.headers['content-type']).toContain('application/pdf');
    expect(one.headers['content-disposition']).toContain('K5-1.pdf');
    expect(one.headers['x-skipped']).toBe('0');
    expect((one.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    expect(pageCount(one.body)).toBe(1);

    const merged = await api(A).post('/sales/receipts/e-adisyon/pdf').send({ ids }).buffer(true).parse(binary).expect(200);
    expect(merged.headers['content-type']).toContain('application/pdf');
    expect(merged.headers['x-skipped']).toBe('1');
    expect(pageCount(merged.body)).toBe(2);

    const zip = await api(A).post('/sales/receipts/e-adisyon/pdf').send({ ids, mode: 'zip' }).buffer(true).parse(binary).expect(200);
    expect(zip.headers['content-type']).toContain('application/zip');
    expect(zip.headers['x-skipped']).toBe('1');
    const names = (zip.body as Buffer).toString('latin1');
    expect(names).toContain('BENIOKU.txt');
    expect(names).toContain('K5-1.pdf');
    expect(names).toContain('K5-2.pdf');
    expect(names).not.toContain('K5-3.pdf');

    // Yalnız iptal seçiliyse dosya yok; boş seçim ve tanımsız biçim geri çevrilir.
    await api(A).post('/sales/receipts/e-adisyon/pdf').send({ ids: [ids[2]] }).expect(400);
    await api(A).post('/sales/receipts/e-adisyon/pdf').send({ ids: [] }).expect(400);
    await api(A).post('/sales/receipts/e-adisyon/pdf').send({ ids, mode: 'tar' }).expect(400);
    // Hesap ayrımı: başka hesap bu adisyonları göremez.
    await api(B, B).post('/sales/receipts/e-adisyon/pdf').send({ ids }).expect((r) => expect([403, 404]).toContain(r.status));
    // Yalnız satış gören kişi PDF'i alır.
    await api(salesOnly).post('/sales/receipts/e-adisyon/pdf').send({ ids: [ids[0]] }).expect(200);

    const logs = await db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE account_id = $1 AND entity_id = 'sales-e-adisyon-pdf'`, [A.accountId]);
    expect(logs.rows[0].n).toBeGreaterThanOrEqual(3);
  });

  it('6b: SAP toplu kayıt şablonu muhasebedeki SAP düzeniyle; şirket kodu, 40/50 anahtarı, denge denetimi; FINANCE_VIEW ister', async () => {
    const x = await api(A).post('/sales/receipts/e-adisyon/sap').send({ ids, companyCode: 'TR01' }).buffer(true).parse(binary).expect(200);
    expect(x.headers['content-type']).toContain('spreadsheetml');
    expect(x.headers['content-disposition']).toMatch(/e-adisyon-sap-.*\.xlsx/);
    expect(x.headers['x-skipped']).toBe('1');
    const body = (x.body as Buffer).toString('utf8');
    expect(body).toContain('Şirket kodu (BUKRS)');
    expect(body).toContain('Kayıt anahtarı (BSCHL)');
    expect(body).toContain('TR01');
    expect(body).toContain('K5-1');
    expect(body).toContain('K5-2');
    expect(body).not.toContain('K5-3');
    expect(body).toContain('SAP denetimi');
    expect(body).toContain('Bütün belgeler dengeli');
    expect(body).toContain('iptal ya da açık adisyon alınmadı');

    // Aynı fişler muhasebe yevmiyesinin adisyon bazlı SAP dışa aktarımında da var.
    const journal = await api(A).get('/accounting/journal/export').query({ businessId: A.businessId, from: TODAY, to: TODAY, layout: 'SAP', format: 'csv', salesBasis: 'TICKET' }).expect(200);
    expect(journal.text).toContain('K5-1');

    await api(A).post('/sales/receipts/e-adisyon/sap').send({ ids, companyCode: 'ÇOK-UZUN' }).expect(400);
    await api(A).post('/sales/receipts/e-adisyon/sap').send({ ids: [ids[2]] }).expect(400);
    await api(salesOnly).post('/sales/receipts/e-adisyon/sap').send({ ids }).expect(403);
    await api(B, B).post('/sales/receipts/e-adisyon/sap').send({ ids }).expect((r) => expect([403, 404]).toContain(r.status));
  });
});
