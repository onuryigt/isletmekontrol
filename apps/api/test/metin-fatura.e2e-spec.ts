/** CSV ya da metin fatura asistanda ve toplu okumada taslağa döner; tanınmayan tür açık nedenle reddedilir. */
import { INestApplication } from '@nestjs/common';

import { createTestApp, signup, SignedUp } from './helpers';
import { posKit } from './pos-helpers';

jest.setTimeout(180_000);

const day = () => new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);

describe('metin ve CSV fatura', () => {
  let app: INestApplication;
  let A: SignedUp;
  const env = process.env.INVOICE_READER_DRIVER;
  const { api } = posKit(() => app, () => A);
  const csv = (no: string) => Buffer.from(`Fatura No;${no}\nTarih;${day()}\nTedarikçi;Manav Ali\nÜrün;Miktar;Birim;Birim Fiyat;KDV %\nDomates;5;Kg;40,00;1\nKasa;2;Adet;100,00;20\nGenel Toplam;442,00\n`);
  const ask = (file: Buffer, filename: string, contentType: string) => api(A).post('/ai/invoice-draft').query({ branchId: A.branchId }).attach('file', file, { filename, contentType });

  beforeAll(async () => {
    // Metin için dış okuyucu gerekmez.
    process.env.INVOICE_READER_DRIVER = 'none';
    app = await createTestApp();
    A = await signup(app, 'Metin Fatura');
    for (const m of ['FINANCE', 'AI']) await api(A).put(`/modules/${m}`).send({ enabled: true }).expect(200);
  });
  afterAll(async () => {
    await app?.close();
    if (env === undefined) delete process.env.INVOICE_READER_DRIVER;
    else process.env.INVOICE_READER_DRIVER = env;
  });

  it('asistana yüklenen CSV ve metin taslak fatura olur', async () => {
    const res = (await ask(csv('CSV-1'), 'fatura.csv', 'text/csv').expect(200)).body;
    expect(res).toMatchObject({ via: 'TEXT', result: { status: 'APPLIED' } });
    expect((await api(A).get(`/finance/invoices/${res.result.invoiceId}`).expect(200)).body).toMatchObject({ status: 'DRAFT', documentNo: 'CSV-1', documentDate: day(), partyName: 'Manav Ali', grandTotal: 44_200 });
    expect(res.reading).toMatchObject({ lineCount: 2, unmatchedLineCount: null, model: null, supplierName: 'Manav Ali', documentTotal: 44_200, durationMs: expect.any(Number) });
    const txt = (await ask(Buffer.from('Fatura No: TXT-1\nTedarikçi: Manav Ali\nMarul 10 adet x 15,00 TL KDV %1\n'), 'not.txt', 'text/plain').expect(200)).body;
    expect((await api(A).get(`/finance/invoices/${txt.result.invoiceId}`).expect(200)).body).toMatchObject({ documentNo: 'TXT-1', grandTotal: 15_150 });
  });

  it('tanınmayan tür ve faturaya benzemeyen metin nedeniyle reddedilir', async () => {
    const zip = await ask(Buffer.from([0x50, 0x4b, 3, 4, 0, 0, 0, 0]), 'fatura.xlsx', 'application/octet-stream').expect(400);
    expect(zip.body).toMatchObject({ code: 'UNSUPPORTED_DOCUMENT', message: expect.stringContaining('Excel ya da Word') });
    expect((await ask(Buffer.from([1, 2, 3, 0]), 'x.bin', 'application/octet-stream').expect(400)).body.code).toBe('UNSUPPORTED_DOCUMENT');
    expect((await ask(Buffer.from('Merhaba, faturayı yarın gönderirim.'), 'not.txt', 'text/plain').expect(400)).body.code).toBe('NO_INVOICE_IN_TEXT');
  });

  it('taslak yanıtı eşleşmeyen kalem sayısını verir; öğrenilmiş kalem stok kartıyla yazılır', async () => {
    await api(A).put('/modules/STOCK').send({ enabled: true }).expect(200);
    const kg = (await api(A).get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'kg').id;
    const categoryId = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Manav' }).expect(201)).body.id;
    const productId = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId, name: 'Domates kartı', unitId: kg }).expect(201)).body.id;
    await api(A).post('/finance/line-matches').send({ businessId: A.businessId, lineText: 'Domates', productId, unitId: kg }).expect(201);
    const res = (await ask(csv('CSV-9'), 'fatura.csv', 'text/csv').expect(200)).body;
    expect(res.reading).toMatchObject({ lineCount: 2, unmatchedLineCount: 1 });
    expect(res.result.notes).toEqual(expect.arrayContaining([expect.stringMatching(/^1 kalem stok/)]));
    const inv = (await api(A).get(`/finance/invoices/${res.result.invoiceId}`).expect(200)).body;
    expect(inv.lines.map((l: any) => l.stockProductId ?? null)).toEqual([productId, null]);
    expect(inv.grandTotal).toBe(44_200);
  });

  it('toplu okumada CSV okunur, dosyası geri iner, okunamayan nedeniyle ayrılır', async () => {
    const id = (await api(A).post('/finance/invoice-reader/batches').query({ businessId: A.businessId }).attach('files', csv('CSV-2'), 'a.csv').attach('files', Buffer.from('GIF89a..'), 'b.gif').expect(201)).body.id;
    let b: any;
    for (let i = 0; i < 50; i++) {
      b = (await api(A).get(`/finance/invoice-reader/batches/${id}`).expect(200)).body;
      if (!b.busy) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(b.items[0]).toMatchObject({ status: 'READ', via: 'TEXT', documentNo: 'CSV-2', lineCount: 2, totalGap: 0, mimeType: 'text/csv' });
    expect(b.items[1]).toMatchObject({ status: 'FAILED', error: expect.stringContaining('GIF') });
    const file = await api(A).get(`/finance/invoice-reader/batches/items/${b.items[0].id}/file`).buffer(true).expect(200);
    expect(file.headers['content-type']).toContain('text/csv');
    expect(file.text).toContain('Domates;5');
  });
});
