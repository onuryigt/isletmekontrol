/**
 * Excel ile yeni ürün içe aktarma (ön izleme, kategori bağlama/oluşturma,
 * barkod tekilliği, satır numaralı hata) ve tam katalog dışa aktarımı.
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { createTestApp, signup, SignedUp } from './helpers';
import { posKit } from './pos-helpers';

const binary = (res: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

describe('Excel ile ürün içe aktarma ve katalog dışa aktarımı', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  const kit = posKit(() => app, () => A);
  const { api, invite } = kit;
  const menu = async () => (await api(A).get('/pos/menu').query({ businessId: A.businessId }).expect(200)).body;
  const importRows = (rows: Record<string, unknown>[], dryRun: boolean) => api(A).post('/pos/menu/items-import').send({ businessId: A.businessId, dryRun, rows });

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Aktarım Kafe');
    B = await signup(app, 'Öbür Kafe');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    await api(B, B).put('/modules/POS').send({ enabled: true }).expect(200);
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
  });
  afterAll(async () => {
    await app.close();
  });

  it('kod veritabanındaki tekillikle karşılaştırılır: "SAHIP" ile "sahip" aynı koddur, satır hatası olur', async () => {
    const S = await signup(app, 'Kod Kafe');
    await api(S, S).put('/modules/POS').send({ enabled: true }).expect(200);
    const biz = { businessId: S.businessId };
    await api(S, S).post('/pos/menu/items').send({ ...biz, name: 'Özel tabak', code: 'sahip', price: 8_500 }).expect(201);
    const row = (n: number, name: string, code: string) => ({ row: n, category: 'Özel', name, code, price: '50' });
    const rows = [row(2, 'Tabak 2', 'SAHIP'), row(3, 'Tabak 3', 'IZGARA'), row(4, 'Tabak 4', 'izgara')];
    const done = (await api(S, S).post('/pos/menu/items-import').send({ ...biz, dryRun: false, rows }).expect(200)).body;
    expect(done.rows.map((r: any) => [r.status, r.message])).toEqual([
      ['error', '"SAHIP" kodu "Özel tabak" ürününde kullanılıyor.'], ['create', null], ['error', '"izgara" kodu 3. satırda da var.'],
    ]);
    // Fiyat dosyası da ürünü aynı kuralla bulur.
    const priced = (await api(S, S).post('/pos/menu/price-import').send({ ...biz, dryRun: true, rows: [{ row: 2, code: 'SAHIP', price: '90' }, { row: 3, code: 'Izgara', price: '60' }] }).expect(200)).body;
    expect(priced.rows.map((r: any) => r.name)).toEqual(['Özel tabak', 'Tabak 3']);
  });

  it('ön izler, kategoriye adla bağlar ya da oluşturur, yalnız geçerli satırları yazar', async () => {
    const kahve = (await api(A).post('/pos/menu/categories').send({ businessId: A.businessId, name: 'Kahveler' }).expect(201)).body;
    await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Latte', code: 'LT', barcode: '8690000000017', price: 8_500, menuCategoryId: kahve.id }).expect(201);
    const rows = [
      { row: 2, category: 'kahveler', name: 'Americano', price: '75,50', taxPercent: '10', barcode: '8690000000031', extraBarcodes: 'AM-1, AM-2' },
      { row: 3, category: 'İçecekler › Meşrubat', name: 'Kola', price: 40, taxPercent: 20 },
      { row: 4, category: 'Şarküteri', name: 'Beyaz peynir', price: '320', unit: 'kg', taxPercent: '1' },
      { row: 5, category: 'Kahveler', name: 'Latte', price: '90' },
      { row: 6, category: 'Kahveler', name: 'Mocha', price: '95', barcode: '8690000000017' },
      { row: 7, category: 'Kahveler', name: 'Flat white', price: 'doksan' },
      { row: 8, category: '', name: 'Simit', price: '20' },
      { row: 9, category: 'Kahveler', name: 'Cortado', price: '85', extraBarcodes: 'AM-2' },
    ];
    const before = (await menu()).items.length;
    const preview = (await importRows(rows, true).expect(200)).body;
    expect(preview.summary).toEqual({ create: 3, exists: 1, errors: 4, newCategories: 3 });
    expect(preview.created).toBe(0);
    expect(preview.newCategories).toEqual([
      { name: 'İçecekler', parent: null },
      { name: 'Meşrubat', parent: 'İçecekler' },
      { name: 'Şarküteri', parent: null },
    ]);
    const by = new Map<number, any>(preview.rows.map((r: any) => [r.row, r]));
    expect(by.get(2)).toMatchObject({ status: 'create', category: 'Kahveler', newCategory: false, price: 7_550, taxRateBp: 1_000 });
    expect(by.get(3)).toMatchObject({ status: 'create', category: 'İçecekler › Meşrubat', newCategory: true });
    expect(by.get(5)).toMatchObject({ status: 'exists' });
    expect(by.get(6)).toMatchObject({ status: 'error', message: expect.stringContaining('"Latte" ürününde') });
    expect(by.get(7)).toMatchObject({ status: 'error', message: 'Fiyat okunamadı: "doksan". Örnek: 45,50' });
    expect(by.get(8)!.message).toMatch(/^Kategori boş/);
    expect(by.get(9)).toMatchObject({ status: 'error', message: 'AM-2 barkodu 2. satırda da var.' });
    // Ön izleme hiçbir şey yazmaz.
    expect((await menu()).items).toHaveLength(before);

    const done = (await importRows(rows, false).expect(200)).body;
    expect(done).toMatchObject({ created: 3, categoriesCreated: 3 });
    const m = await menu();
    const cat = (name: string) => m.categories.find((c: any) => c.name === name);
    expect(cat('Meşrubat').parentId).toBe(cat('İçecekler').id);
    const it = (name: string) => m.items.find((i: any) => i.name === name);
    expect(it('Americano')).toMatchObject({ menuCategoryId: kahve.id, price: 7_550, taxRateBp: 1_000, barcode: '8690000000031', barcodes: ['AM-1', 'AM-2'], saleUnit: 'PIECE', active: true });
    expect(it('Kola')).toMatchObject({ menuCategoryId: cat('Meşrubat').id, price: 4_000, taxRateBp: 2_000 });
    expect(it('Beyaz peynir')).toMatchObject({ menuCategoryId: cat('Şarküteri').id, price: 32_000, taxRateBp: 100, saleUnit: 'KG' });
    expect(m.items.filter((i: any) => i.name === 'Latte')).toHaveLength(1);

    // Aynı dosya ikinci kez: hepsi "zaten var", kategori tekrar açılmaz.
    const again = (await importRows(rows.slice(0, 3), false).expect(200)).body;
    expect(again).toMatchObject({ created: 0, categoriesCreated: 0, summary: { create: 0, exists: 3 } });
    expect((await menu()).categories.filter((c: any) => c.name === 'İçecekler')).toHaveLength(1);

    // Eklenen barkod ürün formunda da dolu sayılır.
    await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Kopya', barcode: 'AM-1', price: 100, menuCategoryId: kahve.id }).expect(409);
  });

  it('yetki ve hesap ayrımı: kasiyer içe aktaramaz, başka hesabın işletmesine yazılmaz', async () => {
    const cashier = await invite('Personel', [{ branchId: A.branchId }], 'Merkez Kasa');
    const rows = [{ row: 2, category: 'Kahveler', name: 'Yasak', price: '10' }];
    await api(cashier).post('/pos/menu/items-import').send({ businessId: A.businessId, dryRun: true, rows }).expect(403);
    await api(cashier).get('/pos/menu/export').query({ businessId: A.businessId }).expect(403);
    await api(B, B).post('/pos/menu/items-import').send({ businessId: A.businessId, dryRun: false, rows }).expect(404);
    await api(B, B).get('/pos/menu/export').query({ businessId: A.businessId }).expect(404);
    await api(A).post('/pos/menu/items-import').send({ businessId: A.businessId, dryRun: true, rows: [{ row: 0, name: 'x' }] }).expect(400);
  });

  it('5.000 satırlık dosya denenir, bir şey yazılmaz; 5.001 satır reddedilir', async () => {
    const count = async () => (await api(B, B).get('/pos/menu').query({ businessId: B.businessId }).expect(200)).body.items.length;
    const before = await count();
    const rows = Array.from({ length: 5_001 }, (_, i) => ({ row: i + 2, category: 'Toplu', name: `Toplu ürün ${i + 1}`, price: '10,50' }));
    const send = (list: object[], dryRun: boolean) => api(B, B).post('/pos/menu/items-import').send({ businessId: B.businessId, dryRun, rows: list });
    for (const dryRun of [true, false]) await send(rows, dryRun).expect(400);
    const preview = (await send(rows.slice(0, 5_000), true).expect(200)).body;
    expect(preview).toMatchObject({ created: 0, summary: { create: 5_000, errors: 0, newCategories: 1 } });
    expect(await count()).toBe(before);
  });

  it('tam katalog: kategori ağacı, ek barkod, şube ve paket fiyatı, seçim grupları, arşiv ve görünürlük', async () => {
    const tatli = (await api(A).post('/pos/menu/categories').send({ businessId: A.businessId, name: 'Tatlılar', showOnPos: false }).expect(201)).body;
    const sutlu = (await api(A).post('/pos/menu/categories').send({ businessId: A.businessId, name: 'Sütlü', parentId: tatli.id }).expect(201)).body;
    const sutlac = (
      await api(A)
        .post('/pos/menu/items')
        .send({ businessId: A.businessId, name: 'Sütlaç', code: 'STL', barcode: '8690000000048', barcodes: ['STL-2'], price: 6_000, menuCategoryId: sutlu.id, deliveryPrices: [{ branchId: kadikoyId, price: 7_000 }] })
        .expect(201)
    ).body;
    const eski = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Eski tatlı', price: 1_000, menuCategoryId: sutlu.id }).expect(201)).body;
    await api(A).patch(`/pos/menu/items/${eski.id}`).send({ archived: true }).expect(200);
    await api(A).put(`/pos/menu/items/${sutlac.id}/branches/${kadikoyId}`).send({ price: 6_500, available: false }).expect(200);
    const group = (await api(A).post('/pos/option-groups').send({ businessId: A.businessId, name: 'Süsleme', options: [{ name: 'Tarçın' }, { name: 'Fındık', priceDelta: 500 }] }).expect(201)).body;
    await api(A).put(`/pos/menu/items/${sutlac.id}/option-groups`).send({ groupIds: [group.id] }).expect(200);

    const csv = await api(A).get('/pos/menu/export').query({ businessId: A.businessId, format: 'csv' }).expect(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.headers['content-disposition']).toMatch(/katalog-aktarim-kafe\.csv/);
    const lines = csv.text.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
    const head = lines[0].split(';');
    expect(head.slice(0, 15)).toEqual(['Kimlik', 'Üst kategori', 'Alt kategori', 'Ürün', 'Kod', 'Barkod', 'Ek barkodlar', 'Birim', 'Fiyat (TL)', 'KDV (%)', 'Tür', 'Satışta', 'Satış ekranında görünür', 'Arşivde', 'Seçim grupları']);
    expect(head).toEqual(expect.arrayContaining(['Kadıköy fiyatı (TL)', 'Kadıköy satışta', 'Kadıköy paket fiyatı (TL)']));
    const row = lines.find((l) => l.includes('Sütlaç'))!.split(';');
    const col = (h: string) => row[head.indexOf(h)];
    expect([col('Üst kategori'), col('Alt kategori'), col('Kod'), col('Ek barkodlar'), col('Satış ekranında görünür'), col('Arşivde'), col('Seçim grupları')]).toEqual(['Tatlılar', 'Sütlü', 'STL', 'STL-2', 'Hayır', 'Hayır', 'Süsleme']);
    expect([col('Kadıköy fiyatı (TL)'), col('Kadıköy satışta'), col('Kadıköy paket fiyatı (TL)')]).toEqual(['65', 'Hayır', '70']);
    expect(lines.some((l) => l.includes('Eski tatlı'))).toBe(false);

    const withArchived = await api(A).get('/pos/menu/export').query({ businessId: A.businessId, format: 'csv', includeArchived: 'true' }).expect(200);
    const archivedRow = withArchived.text.split(/\r?\n/).find((l) => l.includes('Eski tatlı'))!.split(';');
    expect(archivedRow[head.indexOf('Arşivde')]).toBe('Evet');

    const xlsx = await api(A).get('/pos/menu/export').query({ businessId: A.businessId }).buffer(true).parse(binary).expect(200);
    expect(xlsx.headers['content-type']).toMatch(/spreadsheetml/);
    const book = (xlsx.body as Buffer).toString('utf8');
    expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    for (const s of ['name="Ürünler"', 'name="Kategoriler"', 'name="Seçim grupları"', 'Fındık', 'Sütlü']) expect(book).toContain(s);

    // Dışa aktarılan dosya içe aktarmaya geri verilirse hiçbir şey çoğalmaz.
    const rows = lines.slice(1).map((l, i) => {
      const c = l.split(';');
      return { row: i + 2, category: c[1], subCategory: c[2] || null, name: c[3], code: c[4] || null, barcode: c[5] || null, extraBarcodes: c[6] || null, unit: c[7], price: c[8], taxPercent: c[9] };
    });
    const back = (await importRows(rows, true).expect(200)).body;
    expect(back.summary).toMatchObject({ create: 0, errors: 0, exists: rows.length });
  });
});
