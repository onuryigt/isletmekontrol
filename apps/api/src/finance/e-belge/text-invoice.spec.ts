import { decodeText, draftFromText, refusedKind, TextInvoiceError } from './text-invoice';
import { VAT_ROUNDED } from './ubl';

const read = (s: string) => draftFromText(Buffer.from(s));

describe('CSV ve metin faturadan taslak', () => {
  it('noktalı virgüllü Türkçe CSV: üst bilgi, tırnaklı alan, ondalık virgül', () => {
    const d = read(`\uFEFFFatura No;HAL2027000000005\r\nTarih;05.03.2027;Tedarikçi;Hal Sebze Ltd.\r\nVKN;1234567890\r\nÜrün Adı;Miktar;Birim;Birim Fiyat;KDV %;Tutar\r\n"Domates; salkım";5,5;Kg;40,00;1;220,00\r\n"Koli ""büyük""";2;Koli;1.250,50;20;2.501,00\r\nGenel Toplam;;;;;3.223,40\r\n`);
    expect(d).toMatchObject({ documentNo: 'HAL2027000000005', documentDate: '2027-03-05', supplierName: 'Hal Sebze Ltd.', supplierTaxId: '1234567890', currency: null, expectedTotal: 322_340, rounding: 0, uncertainFields: [] });
    expect(d.lines).toEqual([
      expect.objectContaining({ productName: 'Domates; salkım', quantity: 5.5, unit: 'Kg', unitPrice: 4_000, vatRate: 1, vatIncluded: false }),
      expect.objectContaining({ productName: 'Koli "büyük"', quantity: 2, unitPrice: 125_050, vatRate: 20 }),
    ]);
  });

  it('virgüllü İngilizce CSV: belge bilgisi sütunda, ondalık nokta; KDV dahil fiyat', () => {
    const d = read('invoice no,invoice date,supplier,currency,name,qty,unit,price,vat,barcode\nA1,2027-03-05,Acme,USD,Coffee,1.500,kg,12.75,10,869\nA1,2027-03-05,Acme,USD,Tea,2,kg,3,10,\n');
    expect(d).toMatchObject({ documentNo: 'A1', supplierName: 'Acme', currency: 'USD' });
    expect(d.lines[0]).toMatchObject({ quantity: 1.5, unitPrice: 1_275, barcode: '869' });
    const gross = read('Ürün\tMiktar\tKDV dahil fiyat\tKDV\nSu\t1\t10,00\t10');
    expect(gross.lines[0]).toMatchObject({ unitPrice: 1_000, vatIncluded: true });
  });

  it('serbest metin satırları', () => {
    const d = read('Fatura No: M-12\nTarih: 5/3/2027\nTedarikçi: Manav Ali\n\n1. Domates 5 kg x 40,00 TL KDV %1\n- Yeşil biber 2,5 kg * 60 TL KDV %1\nGenel Toplam: 353,50 TL\n');
    expect(d).toMatchObject({ documentNo: 'M-12', documentDate: '2027-03-05', supplierName: 'Manav Ali', expectedTotal: 35_350, rounding: 0 });
    expect(d.lines.map((l) => [l.productName, l.quantity, l.unit, l.unitPrice, l.vatRate])).toEqual([['Domates', 5, 'kg', 4_000, 1], ['Yeşil biber', 2.5, 'kg', 6_000, 1]]);
  });

  it('kesirli KDV oranı yuvarlanınca satır işaretlenir ve söylenir', () => {
    const d = read('Ürün;Miktar;Fiyat;KDV %\nPain;1;10,00;5,5\nVin;1;10,00;20\n');
    expect(d.lines.map((l) => l.vatRate)).toEqual([6, 20]);
    expect(d.uncertainFields).toContain('lines.0.vatRate');
    expect(d.uncertainFields).not.toContain('lines.1.vatRate');
    expect(d.warnings).toContain(VAT_ROUNDED);
    expect(read('Ürün;Miktar;Fiyat;KDV\nÇay;1;10,00;0,20\n')).toMatchObject({ warnings: expect.not.arrayContaining([VAT_ROUNDED]), lines: [{ vatRate: 20 }] });
  });

  it('iki türlü okunan ya da eksik değer işaretlenir, gizlenmez', () => {
    const d = read('Ürün;Miktar;Fiyat\nKasa;1;1.250\n');
    expect(d.lines[0].unitPrice).toBe(125_000);
    expect(d.uncertainFields).toEqual(expect.arrayContaining(['lines.0.unitPrice', 'lines.0.vatRate', 'lines.0.unit', 'documentNo', 'documentDate']));
    const wrong = read('Ürün;Miktar;Birim;Fiyat;KDV;Tutar\nUn;2;Kg;10,00;1;50,00\n');
    expect(wrong.uncertainFields).toEqual(expect.arrayContaining(['lines.0.quantity', 'lines.0.unitPrice']));
    expect(read('Ürün;Miktar;Birim;KDV;Tutar\nUn;4;Kg;1;50,00\n').lines[0].unitPrice).toBe(1_250);
  });

  it('eski Türkçe Windows kodlaması okunur; ikili dosya metin sayılmaz', () => {
    const cp1254 = Buffer.from('Ürün;Miktar;Fiyat\nY00;1;10,00\n'.replace('Y00', 'Biber'), 'latin1');
    expect(draftFromText(cp1254).lines[0].productName).toBe('Biber');
    expect(decodeText(Buffer.from([0x50, 0x4b, 3, 4, 0, 0]))).toBeNull();
    expect(refusedKind(Buffer.from([0x50, 0x4b, 3, 4, 0, 0]))).toBe('Excel ya da Word');
    expect(refusedKind(Buffer.from('GIF89a'))).toBe('GIF');
  });

  it('fatura olmayan metin ve birden çok faturalı dosya reddedilir', () => {
    expect(() => read('merhaba')).toThrow(TextInvoiceError);
    expect(() => read('{"a":1}')).toThrow(/kalemi bulunamadı/);
    expect(() => read('Fatura No;Ürün;Miktar;Fiyat\nA1;Un;1;10,00\nA2;Un;1;10,00\n')).toThrow(/birden çok fatura/);
    expect(() => draftFromText(Buffer.alloc(1024 * 1024 + 1, 65))).toThrow(/1 MB/);
  });

  it('tutarın ya da sütun başlığının yanındaki para birimi okunur; yoksa TL varsayılmaz', () => {
    const cur = (text: string) => read(text).currency;
    expect(cur('Domates 5 kg x 40,00 EUR KDV %1')).toBe('EUR');
    expect(cur('Domates 5 kg x €40,00 KDV %1')).toBe('EUR');
    expect(cur('Domates 5 kg x 40,00 TL KDV %1')).toBe('TRY');
    expect(cur('Domates 5 kg x 40,00')).toBeNull();
    expect(cur('Ürün;Miktar;Birim Fiyat;KDV\nFiltre;2;$12.50;20')).toBe('USD');
    expect(cur('Ürün;Miktar;Birim Fiyat (USD);KDV\nFiltre;2;12,50;20')).toBe('USD');
    expect(cur('Ürün;Miktar;Birim Fiyat (€);KDV\nFiltre;2;12,50;20')).toBe('EUR');
    const both = read('Ürün;Miktar;Birim Fiyat;KDV\nFiltre;2;12,50 USD;20\nGenel Toplam;1.200,00 TL');
    expect(both.currency).toBe('USD');
    expect(both.uncertainFields).toContain('currency');
    // Ürün adındaki harfler para birimi sayılmaz.
    expect(cur('Ürün;Miktar;Birim Fiyat\nEUR palet;2;12,50')).toBeNull();
  });

  it('alıcının vergi numarası satıcıya yazılmaz', () => {
    const lines = 'Ürün;Miktar;Fiyat\nUn;1;10,00';
    for (const top of ['Fatura Alıcısı;Bizim Kafe\nVKN;9999999999', 'VKN;9999999999', 'SAYIN\nFirma;Bizim Kafe\nVKN;9999999999']) expect(read(`${top}\n${lines}`)).toMatchObject({ supplierName: null, supplierTaxId: null });
    expect(read(`Alıcı;Bizim Kafe\nVKN;9999999999\nSatıcı;Acme\nVKN;1234567890\n${lines}`)).toMatchObject({ supplierName: 'Acme', supplierTaxId: '1234567890' });
    expect(read('Alıcı;VKN;Ürün;Miktar;Fiyat\nBizim Kafe;9999999999;Un;1;10,00').supplierTaxId).toBeNull();
    expect(read('Tedarikçi;VKN;Ürün;Miktar;Fiyat\nAcme;1234567890;Un;1;10,00')).toMatchObject({ supplierName: 'Acme', supplierTaxId: '1234567890' });
  });

  it.each(['Sipariş Veren', 'Muhatap', 'Nihai Tüketici', 'Yetkili Kişi', 'Sipariş Veren: Ali', 'Abone Bilgileri', 'Telefonla Sipariş Eden Kişi'])('satıcı başlığından sonra gelen "%s" bölümünün numarası satıcıya yazılmaz', (title) => {
    const at = (head: string) => draftFromText(Buffer.from(`${head}\nUn 2 kg x 10,00 TL`)).supplierTaxId;
    expect(at(`Satıcı\nUn Ltd\n${title}\nVKN: 9999999999`)).toBeNull();
    expect(at(`Satıcı: Un Ltd\n${title}\nVKN: 9999999999\nAlıcı\nVKN: 1111111111`)).toBeNull();
    expect(at(`Satıcı\n${title}: Ali\nVKN: 9999999999`)).toBeNull();
    expect(at(`Satıcı\nUn Ltd\nAtatürk Mah. 5. Cad. No: 3\nTel: 0212 000 00 00\nVergi Dairesi: Kadıköy\nVKN: 1234567890\n${title}\nVKN: 9999999999`)).toBe('1234567890');
  });

  it.each(['Abone', 'Yetkili Kişi', 'Ahmet Yılmaz'])('satıcı başlığının hemen altındaki "%s" ad sayılmaz, geçerli numara da yazılmaz', (title) => {
    const d = draftFromText(Buffer.from(`Satıcı\n${title}\nVKN: 1234567890\nUn 2 kg x 10,00 TL`));
    expect(d.supplierTaxId).toBeNull();
    expect(d.uncertainFields).toContain('supplierTaxId');
    expect(draftFromText(Buffer.from('Satıcı\nHal Sebze San. Tic. A.Ş.\nVKN: 1234567890\nUn 2 kg x 10,00 TL')).supplierTaxId).toBe('1234567890');
    expect(draftFromText(Buffer.from('Satıcı\nVKN: 1234567890\nUn 2 kg x 10,00 TL')).supplierTaxId).toBe('1234567890');
  });

  it('kalem tablosunda satıcı ile numara arasına giren tanınmayan sütun satıcıyı belirsiz yapar', () => {
    const at = (head: string) => draftFromText(Buffer.from(`${head};Ürün;Miktar;Fiyat\nUn Ltd;Ali;9999999999;Un;1;10,00`)).supplierTaxId;
    expect(at('Satıcı;Abone;VKN')).toBeNull();
    expect(draftFromText(Buffer.from('Satıcı;Tarih;VKN;Ürün;Miktar;Fiyat\nUn Ltd;01.03.2027;1234567890;Un;1;10,00')).supplierTaxId).toBe('1234567890');
  });

  it('tablonun içindeki toplam ve vergi satırları ürün olmaz', () => {
    const at = (rows: string) => draftFromText(Buffer.from(`Ürün;Miktar;Fiyat;Tutar\nUn;2;10,00;20,00\n${rows}\nÖdenecek Tutar;;;24,00`));
    for (const row of ['Hesaplanan KDV;;;4,00', 'Hesaplanan KDV (%20);;;4,00', 'KDV %20;4,00', 'KDV Matrahı;;20,00', 'Toplam İskonto;;;0,00', 'Toplam KDV;;;4,00', 'Mal Hizmet Toplam Tutarı;;;20,00', 'Vergiler Hariç Toplam;;;20,00']) {
      const d = at(row);
      expect([row, d.lines.map((l) => l.productName)]).toEqual([row, ['Un']]);
      expect(d.warnings.join()).toContain('ödenecek tutardan farklı');
    }
    expect(at('KDV Rehberi Kitabı;;;4,00').lines).toHaveLength(2);
    expect(at('Net İndirim;1;4,00;4,00').lines).toHaveLength(2);
  });

  it('yüzde iskonto tutar sayılmaz; kayan sütun işaretlenir', () => {
    expect(read('Ürün;Miktar;Birim Fiyat;KDV;İskonto\nUn;5;40,00;1;%10').lines[0]).toMatchObject({ unitPrice: 4_000, discount: 2_000 });
    expect(read('Ürün;Miktar;Birim Fiyat;İskonto %;Tutar\nUn;5;40,00;10;180,00').lines[0]).toMatchObject({ unitPrice: 4_000, discount: 2_000 });
    expect(read('Ürün;Miktar;İskonto %;Tutar\nUn;5;10;180,00').lines[0]).toMatchObject({ unitPrice: 4_000, discount: 2_000 });
    expect(read('Ürün;Miktar;Birim Fiyat;İskonto\nUn;5;40,00;20,00').lines[0]).toMatchObject({ unitPrice: 4_000, discount: 2_000 });
    const shifted = read('Ürün,Miktar,Birim,Birim Fiyat,KDV\nDomates,5,kg,40,00,1');
    expect(shifted.uncertainFields).toEqual(expect.arrayContaining(['lines.0.unitPrice', 'lines.0.vatRate']));
    expect(shifted.warnings).toEqual([expect.stringContaining('başlıktan çok sütun')]);
  });
});
