/**
 * POS-6 ürün etiketleri uçtan uca: A4 (3×8) ve 60×40 PDF (içerik türü, sayfa
 * sayısı), şube fiyatı, son kullanılan ölçünün hatırlanması, "değişenleri
 * bas" (son basımdan beri fiyatı değişen ürünler), doğrulama ve hesap ayrımı.
 */
import request from 'supertest';

import { receiptWorld, ReceiptWorld } from './pos6-receipt-kit';

jest.setTimeout(120_000);

const binary = (r: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  r.on('data', (c: Buffer) => chunks.push(c));
  r.on('end', () => cb(null, Buffer.concat(chunks)));
};
const pages = (pdf: Buffer) => (pdf.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length;

describe('POS-6 ürün etiketleri', () => {
  let w: ReceiptWorld;
  const api = () => w.kit.api(w.A);

  beforeAll(async () => {
    w = await receiptWorld();
  });
  afterAll(async () => {
    await w?.app.close();
  });

  const pdf = (body: object) => api().post('/pos/labels/pdf').send(body).buffer(true).parse(binary as never);

  it('A4: 25 etiket iki sayfa; içerik türü PDF', async () => {
    const res = await pdf({ branchId: w.A.branchId, size: 'A4', items: [{ menuItemId: w.items.Latte, copies: 20 }, { menuItemId: w.items['Kuru kayısı'], copies: 5 }] }).expect(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toContain('etiketler-a4.pdf');
    expect(res.headers['x-label-count']).toBe('25');
    expect(res.headers['x-page-count']).toBe('2');
    const body = res.body as Buffer;
    expect(body.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pages(body)).toBe(2);
  });

  it('60×40: etiket başına sayfa; ölçü işletmede hatırlanır', async () => {
    const res = await pdf({ businessId: w.A.businessId, size: '60x40', items: [{ menuItemId: w.items.Latte }, { menuItemId: w.items['Izgara köfte'], copies: 2 }], fields: { barcode: false } }).expect(200);
    expect(pages(res.body as Buffer)).toBe(3);
    const changed = (await api().get('/pos/labels/changed').query({ businessId: w.A.businessId }).expect(200)).body;
    expect(changed).toEqual({ size: '60x40', items: [] });
    const s = (await api().get('/pos/print-settings').query({ businessId: w.A.businessId }).expect(200)).body;
    expect(s.values.labelSize).toBe('60x40');
    // Ölçü verilmezse son kullanılan.
    const again = await pdf({ businessId: w.A.businessId, items: [{ menuItemId: w.items.Latte }] }).expect(200);
    expect(again.headers['x-label-size']).toBe('60x40');
  });

  it('serbest en x boy ve yön: sınırlar içinde basılır, hatırlanır; sınır dışı ölçü ve yön reddedilir', async () => {
    const businessId = w.A.businessId;
    const items = [{ menuItemId: w.items.Latte, copies: 2 }];
    const res = await pdf({ businessId, size: '30x58', orientation: 'VERTICAL', items }).expect(200);
    expect(res.headers['content-disposition']).toContain('etiketler-30x58.pdf');
    expect(res.headers['x-label-orientation']).toBe('VERTICAL');
    expect(pages(res.body as Buffer)).toBe(2);
    expect((res.body as Buffer).toString('latin1')).toMatch(/MediaBox \[0 0 85\.0\d* 164\.4\d*\]/);
    const s = (await api().get('/pos/print-settings').query({ businessId }).expect(200)).body;
    expect(s.values).toMatchObject({ labelSize: '30x58', labelOrientation: 'VERTICAL' });
    expect(s.labelLimits).toEqual({ min: 20, max: 150, orientations: ['HORIZONTAL', 'VERTICAL'] });
    const again = await pdf({ businessId, items }).expect(200);
    expect([again.headers['x-label-size'], again.headers['x-label-orientation']]).toEqual(['30x58', 'VERTICAL']);
    for (const size of ['19x40', '40x151', '30×58', '30x58x2']) {
      const r = await api().post('/pos/labels/pdf').send({ businessId, size, items }).expect(400);
      expect(r.body.code).toBe('POS_LABEL_SIZE');
    }
    await api().post('/pos/labels/pdf').send({ businessId, size: '30x58', orientation: 'SIDEWAYS', items }).expect(400);
    // Ayar ucundan da kaydolur; öteki hesabın ayarı değişmez.
    await api().put('/pos/print-settings').send({ businessId, values: { labelSize: '58x30', labelOrientation: 'HORIZONTAL' } }).expect(200);
    await api().put('/pos/print-settings').send({ businessId, values: { labelSize: '10x10' } }).expect(400);
    await w.kit.api(w.B, w.B).put('/pos/print-settings').send({ businessId, values: { labelSize: '60x40' } }).expect(404);
    const foreign = (await w.kit.api(w.B, w.B).get('/pos/print-settings').query({ businessId: w.B.businessId }).expect(200)).body;
    expect(foreign.values).toMatchObject({ labelSize: 'A4', labelOrientation: 'HORIZONTAL' });
    await pdf({ businessId, size: '60x40', items }).expect(200);
  });

  it('dört yazı boyutu yüzde ile seçilir, işletmede hatırlanır; sınır dışı reddedilir', async () => {
    const businessId = w.A.businessId;
    const items = [{ menuItemId: w.items.Latte }];
    await pdf({ businessId, items, textSize: { name: 80, price: 150 } }).expect(200);
    const s = (await api().get('/pos/print-settings').query({ businessId }).expect(200)).body;
    expect(s.values).toMatchObject({ labelNameSize: 80, labelPriceSize: 150, labelUnitPriceSize: 100, labelBarcodeSize: 100 });
    expect(s.labelTextLimits).toEqual({ min: 50, max: 200 });
    await pdf({ businessId, items, textSize: { price: 100 } }).expect(200);
    expect((await api().get('/pos/print-settings').query({ businessId }).expect(200)).body.values).toMatchObject({ labelNameSize: 80, labelPriceSize: 100 });
    for (const textSize of [{ name: 49 }, { price: 201 }, { barcode: 99.5 }, { title: 100 }]) await api().post('/pos/labels/pdf').send({ businessId, items, textSize }).expect(400);
  });

  it('yön bilmeyen eski ekran başka ölçü seçince yazı dönmez; ölçü de verilmezse son yön kalır', async () => {
    const businessId = w.A.businessId;
    const items = [{ menuItemId: w.items.Latte }];
    await pdf({ businessId, size: '30x58', orientation: 'VERTICAL', items }).expect(200);
    expect((await pdf({ businessId, items }).expect(200)).headers['x-label-orientation']).toBe('VERTICAL');
    expect((await pdf({ businessId, size: '30x58', items }).expect(200)).headers['x-label-orientation']).toBe('VERTICAL');
    expect((await pdf({ businessId, size: '60x40', items }).expect(200)).headers['x-label-orientation']).toBe('HORIZONTAL');
  });

  it('"değişenleri bas": fiyatı değişen ürün listede; yeniden basınca düşer; şube fiyatı', async () => {
    await api().patch(`/pos/menu/items/${w.items.Latte}`).send({ price: 11_000 }).expect(200);
    let changed = (await api().get('/pos/labels/changed').query({ businessId: w.A.businessId }).expect(200)).body;
    expect(changed.items).toEqual([expect.objectContaining({ menuItemId: w.items.Latte, name: 'Latte', lastPrice: 9_500, price: 11_000 })]);
    await pdf({ businessId: w.A.businessId, items: changed.items.map((i: any) => ({ menuItemId: i.menuItemId })) }).expect(200);
    changed = (await api().get('/pos/labels/changed').query({ businessId: w.A.businessId }).expect(200)).body;
    expect(changed.items).toEqual([]);
    // Şube basımı şube fiyatıyla izlenir.
    const branchChanged = (await api().get('/pos/labels/changed').query({ branchId: w.A.branchId }).expect(200)).body;
    expect(branchChanged.items.map((i: any) => i.name).sort()).toEqual(['Latte']);
  });

  it('doğrulama ve hesap ayrımı', async () => {
    await api().post('/pos/labels/pdf').send({ businessId: w.A.businessId, items: [] }).expect(400);
    await api().post('/pos/labels/pdf').send({ businessId: w.A.businessId, size: 'A5', items: [{ menuItemId: w.items.Latte }] }).expect(400);
    await api().post('/pos/labels/pdf').send({ businessId: w.A.businessId, items: [{ menuItemId: w.items.Latte, copies: 101 }] }).expect(400);
    await api().post('/pos/labels/pdf').send({ items: [{ menuItemId: w.items.Latte }] }).expect(400);
    const foreign = (await w.kit.api(w.B, w.B).post('/pos/menu/items').send({ businessId: w.B.businessId, name: 'Yabancı', price: 100 }).expect(201)).body.id;
    const bad = await api().post('/pos/labels/pdf').send({ businessId: w.A.businessId, items: [{ menuItemId: foreign }] }).expect(400);
    expect(bad.body.code).toBe('POS_LABEL_ITEM');
    await w.kit.api(w.B, w.B).post('/pos/labels/pdf').send({ businessId: w.A.businessId, items: [{ menuItemId: w.items.Latte }] }).expect((r) => expect([403, 404]).toContain(r.status));
  });
});
