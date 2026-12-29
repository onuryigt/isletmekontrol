import { draftFromFile, isHtml, textOf } from './structured-invoice';
import { TextInvoiceError } from './text-invoice';

const json = (v: unknown) => draftFromFile(Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)));
const html = (v: string) => draftFromFile(Buffer.from(v));

describe('JSON faturadan taslak', () => {
  it('Türkçe düz anahtarlar, metin tutarlar', () => {
    const d = json({ fatura_no: 'J-1', tarih: '05.03.2027', tedarikci: 'Hal Sebze', vkn: 1234567890, kalemler: [{ urun_adi: 'Domates', miktar: '5,5', birim: 'Kg', birim_fiyat: '40,00', kdv_orani: 1 }], genel_toplam: '222,20' });
    expect(d).toMatchObject({ documentNo: 'J-1', documentDate: '2027-03-05', supplierName: 'Hal Sebze', supplierTaxId: '1234567890', expectedTotal: 22_220, uncertainFields: [] });
    expect(d.lines).toEqual([expect.objectContaining({ productName: 'Domates', quantity: 5.5, unit: 'Kg', unitPrice: 4_000, vatRate: 1, vatIncluded: false })]);
  });

  it('iç içe İngilizce anahtarlar; alıcının bilgisi satıcı sanılmaz', () => {
    const d = json({
      customer: { name: 'Bizim Kafe', taxId: '9999999999' },
      invoice: { number: 'INV-7', date: '2027-03-05', supplier: { name: 'Acme', taxId: '1234567890' }, currency: 'USD', payments: [{ name: 'Cash', amount: 3 }], items: [{ product: { name: 'Coffee', barcode: 8690000000001 }, quantity: { value: 1.125, unit: 'kg' }, unitPrice: { amount: 1250, currency: 'USD' }, vat: { amount: 281.25, rate: 0.2 } }] },
    });
    expect(d).toMatchObject({ documentNo: 'INV-7', supplierName: 'Acme', supplierTaxId: '1234567890', currency: 'USD' });
    expect(d.lines).toEqual([expect.objectContaining({ productName: 'Coffee', barcode: '8690000000001', quantity: 1.125, unit: 'kg', unitPrice: 125_000, vatRate: 20 })]);
    expect(d.uncertainFields!.filter((f) => f.startsWith('lines.'))).toEqual([]);
    expect(json({ customer: { taxId: '9999999999' }, items: [{ name: 'Un', qty: 1, price: 2 }] }).supplierTaxId).toBeNull();
  });

  it.each(['accountingCustomerParty', 'invoiceRecipient', 'faturaAlıcısı', 'deliveryAddress', 'teslimAlan', 'billingAddress', 'muhatap', 'company'])('%s satıcı sayılmaz', (name) => {
    const items = [{ name: 'Un', qty: 1, price: 2 }];
    expect(json({ [name]: { name: 'Bizim Kafe', taxId: '9999999999' }, items })).toMatchObject({ supplierName: null, supplierTaxId: null });
    expect(json({ [name]: { party: { taxId: '9999999999' } }, supplier: { party: { taxId: '1234567890' } }, items }).supplierTaxId).toBe('1234567890');
  });

  it('kime ait olduğu yazmayan vergi numarası satıcıya yalnız dayanağı varsa yazılır', () => {
    const items = [{ name: 'Un', qty: 1, price: 2 }];
    expect(json({ taxId: '9999999999', items }).supplierTaxId).toBeNull();
    expect(json({ customerName: 'Bizim Kafe', taxId: '9999999999', items }).supplierTaxId).toBeNull();
    expect(json({ customerName: 'Bizim Kafe', supplierTaxId: '1234567890', items }).supplierTaxId).toBe('1234567890');
    expect(json({ taxId: '9999999999', supplier: { taxId: '1234567890' }, items }).supplierTaxId).toBe('1234567890');
    expect(json({ header: { supplierName: 'Acme', taxId: '1234567890' }, items })).toMatchObject({ supplierName: 'Acme', supplierTaxId: '1234567890' });
    expect(json({ invoiceRecipient: { taxId: '9999999999', items } }).supplierTaxId).toBeNull();
  });

  it('KDV dahil işareti fiyatı KDV dahil sayar', () => {
    expect(json({ kdvDahil: true, items: [{ name: 'Su', qty: 2, price: 11, vat: 10 }] }).lines[0]).toMatchObject({ unitPrice: 1_100, vatIncluded: true });
  });

  it('düz satır listesi okunur; iki fatura, ödeme listesi ve bozuk JSON reddedilir', () => {
    expect(json([{ 'Fatura No': 'A1', Ürün: 'Un', Miktar: 1, Fiyat: 10 }, { 'Fatura No': 'A1', Ürün: 'Tuz', Miktar: 1, Fiyat: 5 }])).toMatchObject({ documentNo: 'A1', lines: [{ productName: 'Un' }, { productName: 'Tuz' }] });
    const line = [{ name: 'Un', qty: 1, price: 2 }];
    expect(() => json([{ invoiceNo: 'A', items: line }, { invoiceNo: 'B', items: line }])).toThrow(/birden çok fatura/);
    expect(() => json([{ 'Fatura No': 'A1', Ürün: 'Un', Miktar: 1, Fiyat: 10 }, { 'Fatura No': 'A2', Ürün: 'Un', Miktar: 1, Fiyat: 10 }])).toThrow(/birden çok fatura/);
    expect(json({ groups: [{ items: line }, { items: line }] }).lines).toHaveLength(2);
    expect(() => json({ payments: [{ name: 'Nakit', amount: 5 }] })).toThrow(TextInvoiceError);
    expect(() => json('{"items":[')).toThrow(TextInvoiceError);
  });
});

describe('HTML faturadan taslak', () => {
  const page = `<?xml version="1.0"?><!-- x --><!DOCTYPE html><html><head><style>td{color:red}</style><script>var a="<table>";</script></head><body>
    <table><tr><td><table><tr><td>HAL SEBZE LTD.</td></tr><tr><td>VKN: 1234567890</td></tr></table></td>
    <td><table><tr><td>SAYIN<br/>B&#304;Z&#304;M KAFE</td></tr><tr><td>VKN: 9999999999</td></tr></table></td></tr></table>
    <table><tr><td>Fatura No:</td><td>GIB2027000000001</td></tr><tr><td>Fatura Tarihi:</td><td>05-03-2027</td></tr></table>
    <table id="lineTable"><tr><th>S&#305;ra No</th><th>Mal Hizmet</th><th>Miktar</th><th>Birim Fiyat</th><th>KDV Oran&#305;</th><th>KDV Tutar&#305;</th><th>Mal Hizmet Tutar&#305;</th></tr>
      <tr><td>1</td><td>S&uuml;t &amp; kaymak</td><td>5,5 KG</td><td>40,00&nbsp;TL</td><td>%1,00</td><td>2,20 TL</td><td>220,00 TL</td></tr></table>
    <table><tr><td>Mal Hizmet Toplam Tutar&#305;</td><td>220,00 TL</td></tr><tr><td>&Ouml;denecek Tutar</td><td>222,20 TL</td></tr></table></body></html>`;

  it('e-Fatura görünümü: satıcı, belge bilgisi, kalemler ve ödenecek tutar', () => {
    const d = html(page);
    expect(d).toMatchObject({ documentNo: 'GIB2027000000001', documentDate: '2027-03-05', supplierTaxId: '1234567890', currency: 'TRY', expectedTotal: 22_220 });
    expect(d.lines).toEqual([expect.objectContaining({ productName: 'Süt & kaymak', quantity: 5.5, unit: 'KG', unitPrice: 4_000, vatRate: 1 })]);
    expect(d.uncertainFields).toEqual(['supplierName']);
  });

  it('kimin olduğu belirsiz vergi numarası yazılmaz; sayfaya bölünen tablo birleşir', () => {
    const t = (n: string) => `<table><tr><th>Ürün<th>Miktar<th>Fiyat<tr><td>${n}<td>1<td>10,00</table>`;
    const d = html(`<div>VKN: 1234567890</div><div>VKN: 9999999999</div>${t('Un')}${t('Tuz')}`);
    expect(d.supplierTaxId).toBeNull();
    expect(d.uncertainFields).toContain('supplierTaxId');
    expect(d.lines.map((l) => l.productName)).toEqual(['Un', 'Tuz']);
  });

  const LINES = '<table><tr><th>Ürün<th>Miktar<th>Fiyat<tr><td>Un<td>1<td>10,00</table>';
  it.each(['Fatura Alıcısı', 'Fatura Adresi', 'Teslim Alan', 'Teslimat Adresi', 'Müşteri Bilgileri', 'SAYIN', 'Muhatap'])('"%s" altındaki vergi numarası satıcıya yazılmaz', (title) => {
    expect(html(`<table><tr><td>${title}</td></tr><tr><td>VKN: 9999999999</td></tr></table>${LINES}`).supplierTaxId).toBeNull();
    const two = html(`<table><tr><td>Satıcı</td></tr><tr><td>VKN: 1234567890</td></tr></table><table><tr><td>${title}</td></tr><tr><td>Bizim Kafe</td></tr></table>${LINES}`);
    expect(two.supplierTaxId).toBe('1234567890');
  });

  it('aynı tabloda satıcıdan sonra gelen başka bölümün numarası yazılmaz; toplam satırı ürün olmaz', () => {
    const items = '<table><tr><th>Ürün<th>Miktar<th>Fiyat<th>Tutar<tr><td>Un<td>2<td>10,00<td>20,00<tr><td colspan=3>Hesaplanan KDV<td>4,00</table>';
    const at = (rows: string[]) => draftFromFile(Buffer.from(`<table>${rows.map((r) => `<tr><td>${r}</td></tr>`).join('')}</table>${items}`));
    for (const title of ['Sipariş Veren', 'Muhatap', 'Nihai Tüketici', 'Abone']) expect(at(['Satıcı', 'Un Ltd', title, 'VKN: 9999999999']).supplierTaxId).toBeNull();
    expect(at(['Satıcı', 'Un Ltd', 'VKN: 1234567890', 'Muhatap', 'VKN: 9999999999']).supplierTaxId).toBe('1234567890');
    expect(at(['Satıcı<td>Abone', 'Un Ltd<td>Ali', '<td>VKN: 9999999999']).supplierTaxId).toBeNull();
    expect(at(['Satıcı<td>Abone', '<td>VKN: 1234567890']).supplierTaxId).toBeNull();
    expect(at(['Satıcı<td>Abone', 'VKN: 1234567890<td>VKN: 9999999999']).supplierTaxId).toBe('1234567890');
    expect(at(['Satıcı<td>Acme', 'VKN<td>1234567890'])).toMatchObject({ supplierName: 'Acme', supplierTaxId: '1234567890' });
    expect(at(['Satıcı']).lines.map((l) => l.productName)).toEqual(['Un']);
  });

  it('yan yana iki taraf aynı satırdaysa hangisinin olduğu tahmin edilmez', () => {
    for (const row of ['<td>Satıcı<td>Alıcı', '<td>Alıcı<td>Satıcı']) expect(html(`<table><tr>${row}<tr><td>VKN: 9999999999<td></table>${LINES}`).supplierTaxId).toBeNull();
  });

  it('iki faturalı, tablosuz ve kapanmayan sayfa', () => {
    expect(() => html('<html><p>Fatura No: A1</p><p>Fatura No: A2</p><table><tr><td>Ürün<td>Fiyat<tr><td>Un<td>1,00</table>')).toThrow(/birden çok fatura/);
    expect(() => html('<html><body>Merhaba</body></html>')).toThrow(TextInvoiceError);
    expect(() => html('<html><script>' + 'x'.repeat(10))).toThrow(TextInvoiceError);
    const start = Date.now();
    expect(() => html('<html>' + '<table><tr><td>'.repeat(50_000))).toThrow(TextInvoiceError);
    expect(() => html('<html>' + '<!--'.repeat(200_000))).toThrow(TextInvoiceError);
    expect(Date.now() - start).toBeLessThan(3_000);
  });

  it('e-Fatura XML HTML sayılmaz; eski Türkçe kodlamalı sayfa okunur', () => {
    expect(isHtml(Buffer.from('<?xml version="1.0"?><Invoice xmlns="x"><html/></Invoice>'))).toBe(false);
    expect(isHtml(Buffer.from('\uFEFF<!doctype html>'))).toBe(true);
    const old = Buffer.from('<html><table class="a" id="b" style="x:y"><tr><td>\xdcr\xfcn</td><td>Fiyat</td></tr><tr><td>\xdeeker</td><td>1,00</td></tr></table></html>', 'latin1');
    expect(textOf(old)).toContain('Şeker');
    expect(draftFromFile(old).lines[0].productName).toBe('Şeker');
  });

  it('CSV eskisi gibi okunur', () => {
    expect(draftFromFile(Buffer.from('Ürün;Miktar;Fiyat\nUn;2;10,00')).lines[0]).toMatchObject({ quantity: 2, unitPrice: 1_000 });
  });
});
