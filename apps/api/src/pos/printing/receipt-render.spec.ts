/** POS-6: fiş şablonu işleyicisi: 42/48 sütun metin çıktısı anlık görüntüleri, ayarlar, kırma, biçimler. */
import { defaultBlocks, escposSize, normalizeBlocks, BlockError, sampleBill, sampleKitchen, sampleLabel, sampleReport, templateSchema, RECEIPT_KINDS } from './receipt-blocks';
import { dateTime, documentToText, money, qty, renderReceipt, tl, wrap } from './receipt-render';
import type { ReceiptBlock, ReceiptKind, ReportReceiptData } from './print-types';

const text = (kind: ReceiptKind, data: Parameters<typeof renderReceipt>[2], columns: number, blocks = defaultBlocks(kind), settings = {}) =>
  documentToText(renderReceipt(kind, blocks, data, columns, settings));

const widthOk = (out: string, columns: number) => out.split('\n').every((l) => l.length <= columns);

describe('biçimler', () => {
  it('kuruş → Türkçe tutar', () => {
    expect(money(123_450)).toBe('1.234,50');
    expect(money(5)).toBe('0,05');
    expect(money(-1_000_000_00)).toBe('-1.000.000,00');
    expect(tl(9_990)).toBe('₺99,90');
    expect(tl(-50)).toBe('-₺0,50');
    expect([tl(9_990, 'TRY'), tl(9_990, 'EUR'), tl(-50, 'usd'), tl(100, 'GBP'), tl(9_990, 'CHF')]).toEqual(['₺99,90', '€99,90', '-$0,50', '£1,00', '99,90 CHF']);
    expect(qty(1.5)).toBe('1,5');
    expect(qty(2)).toBe('2');
  });

  it('tarih fiş verisinin saat diliminde', () => {
    expect(dateTime('2026-12-13T18:42:00.000Z', 'Europe/Istanbul')).toBe('13.12.2026 21:42');
    expect(dateTime('2026-12-13T18:42:00.000Z', 'UTC')).toBe('13.12.2026 18:42');
    expect(dateTime('2026-12-13T18:42:00.000Z', 'Europe/Istanbul', false)).toBe('21:42');
  });

  it('uzun ad sözcük sınırından kırılır, sığmayan sözcük kesilir', () => {
    expect(wrap('Izgara köfte çift porsiyon', 10)).toEqual(['Izgara', 'köfte çift', 'porsiyon']);
    expect(wrap('Şşşşşşşşşşşşş', 5)).toEqual(['Şşşşş', 'şşşşş', 'şşş']);
  });

  it('tasarımcı punto → ESC/POS büyütme', () => {
    expect([12, 26, 29, 30, 34, 44, 47, 48, 60].map(escposSize)).toEqual([1, 1, 1, 2, 2, 2, 2, 3, 3]);
  });
});

describe('fişin para birimi', () => {
  it('genel toplam, ödenen, kalan ve etiket fiyatı kendi birimiyle yazılır', () => {
    const bill = text('BILL', { ...sampleBill(), total: 27_000, paidTotal: 17_000, currency: 'EUR' }, 42);
    expect(bill).toMatch(/GENEL TOPLAM +€270,00/);
    expect(bill).toMatch(/ÖDENEN TUTAR +€170,00/);
    expect(bill).toMatch(/KALAN TUTAR +€100,00/);
    expect(bill).not.toContain('₺');
    const label = text('LABEL', { ...sampleLabel(), price: 1_250, unitPrice: 5_000, currency: 'USD' }, 42);
    expect(label).toContain('$ 1 2 , 5 0');
    expect(label).toContain('$50,00 / kg');
    expect(label).not.toContain('₺');
  });
});

describe('anlık görüntü (42 ve 48 sütun)', () => {
  for (const columns of [42, 48]) {
    it(`adisyon fişi ${columns}`, () => {
      const out = text('BILL', sampleBill(), columns);
      expect(widthOk(out, columns)).toBe(true);
      expect(out).toMatchSnapshot();
    });
    it(`mutfak fişi ${columns} (marş bandı, seçenek, not, alerjen)`, () => {
      const out = text('KITCHEN', sampleKitchen('ORDER'), columns);
      expect(widthOk(out, columns)).toBe(true);
      expect(out).toMatchSnapshot();
    });
    it(`iptal fişi ${columns}`, () => {
      const out = text('VOID', sampleKitchen('VOID'), columns);
      expect(widthOk(out, columns)).toBe(true);
      expect(out).toMatchSnapshot();
    });
    it(`taşıma fişi ${columns}`, () => {
      const out = text('MOVE', sampleKitchen('MOVE'), columns);
      expect(widthOk(out, columns)).toBe(true);
      expect(out).toMatchSnapshot();
    });
    it(`rapor fişi ${columns}`, () => {
      const out = text('REPORT', sampleReport(), columns);
      expect(widthOk(out, columns)).toBe(true);
      expect(out).toMatchSnapshot();
    });
  }
  it('etiket 32', () => {
    expect(text('LABEL', sampleLabel(), 32)).toMatchSnapshot();
  });
});

describe('içerik kuralları', () => {
  it('mutfak fişinde fiyat yok; büyük punto harf aralığıyla, bant köşeli parantezle', () => {
    const out = text('KITCHEN', sampleKitchen('ORDER'), 42);
    expect(out).not.toMatch(/\d+,\d\d/);
    expect(out).toContain('[# 1 2 8   2 .   M A R Ş');
    expect(out).toContain('+   A c ı l ı');
    const small = text('KITCHEN', sampleKitchen('ORDER'), 48, undefined, { kitchenSmallFont: true });
    expect(small).toContain('  + Acılı');
    expect(small).toContain('  - Tavuk şiş');
    expect(small).toContain('1 x Izgara köfte (çift porsiyon, pilav ve');
    const doc = renderReceipt('KITCHEN', defaultBlocks('KITCHEN'), sampleKitchen('ORDER'), 42);
    expect(doc.beep).toBe(true);
    expect(doc.cut).toBe(true);
  });

  it('bant kapalıyken de İPTAL / ZAYİ / TEKRAR basılır', () => {
    const blocks = defaultBlocks('KITCHEN').map((b) => (b.type === 'TICKET_BAND' ? { ...b, enabled: false } : b));
    expect(text('KITCHEN', sampleKitchen('WASTE'), 42, blocks)).toContain('Z A Y İ');
    expect(text('KITCHEN', sampleKitchen('RESEND'), 42, blocks)).toContain('T E K R A R');
    expect(text('KITCHEN', { ...sampleKitchen('ORDER'), course: null }, 42, blocks)).not.toContain('[');
  });

  it('ayarlar: küçük yazı, tek satır menü, fiş no, personel, notlar, KDV tablosu, logo', () => {
    const small = renderReceipt('KITCHEN', defaultBlocks('KITCHEN'), sampleKitchen('ORDER'), 42, { kitchenSmallFont: true });
    const item = small.lines.find((l) => l.text?.includes('Mercimek'))!;
    expect(item.size).toBeUndefined();
    expect(item.font).toBe('B');
    expect(text('KITCHEN', sampleKitchen('ORDER'), 42, undefined, { setMenuSingleLine: true })).not.toContain('Tavuk şiş');
    const k = sampleKitchen('ORDER');
    k.items[2].printAsSingleLine = true;
    expect(text('KITCHEN', k, 42)).not.toContain('Tavuk şiş');

    const off = text('BILL', sampleBill(), 42, undefined, { receiptNumber: false, staffName: false, notesOnBill: false, taxTableOnBill: false });
    expect(off).not.toContain('Adisyon: #128');
    expect(off).not.toContain('Personel:');
    expect(off).not.toContain('Az pişmiş');
    expect(off).not.toContain('Doğum günü');
    expect(off).not.toContain('Matrah');
    const bill = sampleBill();
    bill.business.logoUrl = '/businesses/x/logo';
    expect(text('BILL', bill, 42)).not.toContain('[LOGO]');
    expect(text('BILL', bill, 42, undefined, { logoOnReceipt: true })).toContain('[LOGO]');
  });

  it('QR: bağlantı boşsa şubeninki; ikisi de yoksa basılmaz', () => {
    expect(text('BILL', sampleBill(), 42)).toContain('[QR] https://ornek.example/yorum');
    const blocks = defaultBlocks('BILL').map((b) => (b.type === 'QR' ? { ...b, options: { url: 'https://x.example/a', caption: 'Bize yazın' } } : b));
    const own = text('BILL', sampleBill(), 42, blocks);
    expect(own).toContain('[QR] https://x.example/a');
    expect(own).toContain('Bize yazın');
    expect(text('BILL', { ...sampleBill(), qr: null }, 42)).not.toContain('[QR]');
  });

  it('ön hesapta ödeme yok; ödeme bloğu ve kalan tutar', () => {
    const pre = text('BILL', { ...sampleBill('BILL'), payments: [], paidTotal: 0 }, 42);
    expect(pre).toContain('ÖN HESAP');
    expect(pre).not.toContain('ÖDEMELER');
    expect(pre).not.toContain('KALAN');
    const paid = text('BILL', sampleBill(), 42);
    expect(paid).toContain('Para üstü');
    expect(paid).toMatch(/KALAN TUTAR\s+₺0,00/);
  });

  it('bahşiş kendi ödemesinin altında yazılır; hesabın toplamına ve kalanına karışmaz', () => {
    const payments = [{ name: 'Nakit', amount: 27_000, tip: 3_000, tendered: 50_000, change: 20_000 }, { name: 'Kredi kartı', amount: 1_000, tip: 0 }];
    for (const columns of [32, 42, 48]) {
      const rows = text('BILL', { ...sampleBill(), total: 28_000, paidTotal: 28_000, payments }, columns).split('\n').map((l) => l.trim().replace(/\s+/g, ' '));
      const at = rows.indexOf('Nakit 270,00');
      expect(rows.slice(at, at + 5)).toEqual(['Nakit 270,00', 'Bahşiş 30,00', 'Verilen 500,00', 'Para üstü 200,00', 'Kredi kartı 10,00']);
      expect(rows.filter((l) => l.startsWith('Bahşiş'))).toHaveLength(1);
      expect(rows).toEqual(expect.arrayContaining(['ÖDENEN TUTAR ₺280,00', 'KALAN TUTAR ₺0,00']));
    }
  });

  it('blok sırası ve ters renk, ayraç, alt boşluk uygulanır', () => {
    const blocks: ReceiptBlock[] = normalizeBlocks('REPORT', [
      { type: 'SUMMARY', invert: true, divider: true, spaceAfter: 'MEDIUM' },
      { type: 'TITLE' },
    ]);
    const out = text('REPORT', sampleReport(), 42, blocks);
    expect(out.indexOf('Tutarlar')).toBeLessThan(out.indexOf('Örnek Kafe'));
    expect(out).toContain('[Tutarlar');
    expect(out).toContain('-'.repeat(42) + '\n\n\n');
  });

  it('32 sütunda da hiçbir satır taşmaz', () => {
    for (const kind of RECEIPT_KINDS) {
      const data = kind === 'BILL' ? sampleBill() : kind === 'REPORT' ? sampleReport() : kind === 'LABEL' ? sampleLabel() : sampleKitchen(kind === 'VOID' ? 'VOID' : kind === 'MOVE' ? 'MOVE' : 'ORDER');
      expect(widthOk(text(kind, data, 32), 32)).toBe(true);
    }
  });
});

describe('blok doğrulama', () => {
  it('bilinmeyen ya da çift blok hata; eksikler kapalı eklenir; punto kırpılır', () => {
    expect(() => normalizeBlocks('KITCHEN', [{ type: 'TOTALS' }])).toThrow(BlockError);
    expect(() => normalizeBlocks('BILL', [{ type: 'LOGO' }, { type: 'LOGO' }])).toThrow(BlockError);
    expect(() => normalizeBlocks('BILL', [{ type: 'QR', options: { url: 'http://x.example' } }])).toThrow(/https/);
    expect(() => normalizeBlocks('BILL', [{ type: 'FOOTER', options: { lines: ['x'.repeat(201)] } }])).toThrow(BlockError);
    const b = normalizeBlocks('BILL', [{ type: 'LOGO', size: 99 }, { type: 'TOTALS', size: 3 }]);
    expect(b).toHaveLength(11);
    expect(b[0]).toMatchObject({ type: 'LOGO', size: 60, enabled: true });
    expect(b[1]).toMatchObject({ type: 'TOTALS', size: 12 });
    expect(b.slice(2).every((x) => !x.enabled)).toBe(true);
  });

  it('şema: Kardo blok sayıları (adisyon 11, mutfak 5, rapor 5) ve örnek veri', () => {
    expect(templateSchema('BILL').blocks).toHaveLength(11);
    expect(templateSchema('KITCHEN').blocks.map((b) => b.label)).toEqual(['Adisyon No Bandı', 'Başlık Alanları', 'Ürünler', 'Not / Alerjen', 'Alt Metinler']);
    expect(templateSchema('REPORT').blocks.map((b) => b.type)).toEqual(['TITLE', 'CATEGORIES', 'PAYMENTS', 'SUMMARY', 'FOOTER']);
    expect(templateSchema('BILL').sample).toMatchObject({ ticketNumber: 128 });
  });
});

it('X ve Z raporunda satışsız çekmece açılışı ayrı satırda yer alır', () => {
  const out = text('REPORT', { ...sampleReport(), noSaleOpened: 3 }, 42);
  expect(out).toMatch(/Satışsız çekmece açılışı +3/);
});

describe('E07 fiş alanları', () => {
  it.each(['Roboto', 'Roboto Mono', 'Open Sans', 'Merriweather'])('%s seçimini ön izleme satırlarına taşır, şube bilgilerini yalnız fişte değiştirir', font => {
    const data = sampleBill();
    const options = { titleText: 'Test Unvan', addressText: 'Test Adres', phoneText: '0000', taxText: '0000000000' };
    const blocks = normalizeBlocks('BILL', [{ type: 'BUSINESS_INFO', font, options }]);
    const doc = renderReceipt('BILL', blocks, data, 48);
    for (const value of Object.values(options)) expect(documentToText(doc)).toContain(value);
    expect(doc.lines.some(l => l.family === font)).toBe(true);
    expect(data.business.address).not.toBe('Test Adres');
  });

  it.each([true, false])('mutfak başlığında adisyondan bağımsız Wi-Fi zili %s', wifiBell => {
    const blocks = normalizeBlocks('KITCHEN', [{ type: 'HEADER', size: 20, options: { ticket: false, wifiBell } }]);
    expect(text('KITCHEN', { ...sampleKitchen(), callNumber: 'Z42' }, 42, blocks).includes('Zil: Z42')).toBe(wifiBell);
  });
});

describe('X ve Z fişi bölüm istenmeden değişmez', () => {
  const x: ReportReceiptData = { ...sampleReport(), title: 'X · Ara rapor', noSaleOpened: 1, footer: 'Teşekkürler' };
  const z: ReportReceiptData = { ...sampleReport(), title: 'Z · Kasa kapanışı', summary: [...sampleReport().summary, { label: 'ÖKC', value: 'Z bekliyor' }, { label: 'Fark', value: '-₺1.234.567,89' }] };
  const custom = normalizeBlocks('REPORT', [{ type: 'SUMMARY', bold: true, divider: true }, { type: 'FOOTER', options: { lines: ['Alt metin'] } }, { type: 'TITLE', invert: true, size: 34 }]);
  it.each([32, 42, 48])('%s sütunda belge ve metin aynıdır', (columns) => {
    for (const data of [x, z]) {
      for (const blocks of [defaultBlocks('REPORT'), custom]) {
        const doc = renderReceipt('REPORT', blocks, data, columns);
        expect(JSON.stringify(doc)).toMatchSnapshot();
        expect(documentToText(doc)).toMatchSnapshot();
      }
    }
  });
});

describe('ürün ve kurye bölümleri', () => {
  const plain = { treatQuantity: 0, returnedQuantity: 0, returnedTotal: 0, options: [] };
  const products: NonNullable<ReportReceiptData['products']> = {
    currency: 'TRY', currencies: ['TRY'], currencyTotals: [], pieces: 127, kg: 1.25,
    categories: [
      { name: 'Sıcak içecekler', pieces: 124, kg: 0, total: 529_000, returnedTotal: 9_500, net: 519_500, products: [
        { name: 'Latte', unit: 'PIECE', quantity: 40, treatQuantity: 2, total: 361_000, returnedQuantity: 1, returnedTotal: 9_500, net: 351_500,
          options: [{ group: 'Süt', name: 'Yulaf sütü', quantity: 12, total: 12_000 }, { group: 'Boy', name: 'Büyük', quantity: 7, total: 0 }] },
        { ...plain, name: 'Çay', unit: 'PIECE', quantity: 84, total: 168_000, net: 168_000 },
      ] },
      { name: 'Diğer', pieces: 3, kg: 1.25, total: 123_509_289, returnedTotal: 0, net: 123_509_289, products: [
        { ...plain, name: 'Kuru kayısı', unit: 'KG', quantity: 1.25, total: 52_500, net: 52_500 },
        { ...plain, name: 'Oda', unit: 'LODGING', quantity: 2, total: 0, net: 0 },
        { ...plain, name: 'Közlenmiş patlıcan yatağında çok uzun adı olan özel ızgara köfte tabağı çift kişi', unit: 'PIECE', quantity: 1, total: 123_456_789, net: 123_456_789 },
        { ...plain, name: 'X'.repeat(60), unit: 'PIECE', quantity: 0, total: 0, returnedQuantity: 1, returnedTotal: 123_456_789, net: -123_456_789 },
      ] },
    ],
    reconcile: { items: 124_038_289, returned: 9_500, service: 20_000, nonRevenue: 5_000, revenue: 124_043_789, difference: 0 },
  };
  const courier = { delivered: 12, total: 480_000, cash: 200_000, card: 130_000, online: 150_000, returnedTotal: 0, failed: 1, active: 2, cashOnHand: 200_000, cashHandedOver: 0 };
  const couriers: NonNullable<ReportReceiptData['couriers']> = {
    rows: [
      { kind: 'MEMBER', index: 1, name: 'Ahmet Kaya', averageMinutes: 34, ...courier },
      { kind: 'PLATFORM', index: 2, name: 'Platform kuryesi', averageMinutes: null, ...courier, delivered: 0, returnedTotal: 5_000, failed: 0, active: 0, cashOnHand: null, cashHandedOver: null },
    ],
    currency: 'TRY', currencies: ['TRY'], totals: { ...courier, currencyTotals: [] },
  };
  const data = (extra: Partial<ReportReceiptData> = {}): ReportReceiptData => ({ ...sampleReport(), title: 'Satış raporu', sections: ['PRODUCTS', 'COURIERS'], scopeLines: ['Bütün şube', 'Baskı: 13.12.2026 21:05 · Ayşe'],
    products, couriers, withOptions: true, language: 'tr', ...extra });

  it.each([32, 42, 48])('%s sütunda düzen taşmaz, tutarlar kaybolmaz', (columns) => {
    const doc = renderReceipt('REPORT', defaultBlocks('REPORT'), data(), columns);
    const out = documentToText(doc);
    expect(doc.lines.every(l => (l.text ?? '').length * (l.size ?? 1) <= columns)).toBe(true);
    expect(widthOk(out, columns)).toBe(true);
    for (const amount of ['1.234.567,89', '-1.234.567,89', '-95,00', '3.610,00']) expect(out).toContain(amount);
    expect(out.replace(/\s/g, '')).toContain('X'.repeat(20));
    expect((out.match(/X/g) ?? []).length).toBe(60);
    expect(out).toMatchSnapshot();
  });

  it('kg, gece, seçenek, ikram ve iade satırları okunur; ücretsiz seçenekte tutar yazmaz', () => {
    const out = text('REPORT', data(), 42);
    expect(out).toMatch(/^40 x Latte +3\.610,00$/m);
    expect(out).toMatch(/^ {2}\+ 12 x Yulaf sütü +120,00$/m);
    expect(out).toMatch(/^ {2}\+ 7 x Büyük$/m);
    expect(out).toMatch(/^ {2}İkram 2$/m);
    expect(out).toMatch(/^ {2}İade 1 +-95,00$/m);
    expect(out).toMatch(/^1,25 kg x Kuru kayısı +525,00$/m);
    expect(out).toMatch(/^2 gece x Oda +0,00$/m);
    expect(out).not.toContain('Fark');
    expect(out).not.toContain('Kategorilere göre ürünler');
    expect(text('REPORT', data({ withOptions: false }), 42)).not.toContain('Yulaf');
  });

  it('fark ve seçili kategori ayrı yazılır, terminal süzgecinde kurye nakdi çizgidir', () => {
    const total = { ...couriers.totals, cashOnHand: null, cashHandedOver: null };
    const out = text('REPORT', data({ selected: true, products: { ...products, reconcile: { ...products.reconcile, difference: -300 } },
      couriers: { ...couriers, rows: [{ ...couriers.rows[0], cashOnHand: null, cashHandedOver: null }], totals: total } }), 42);
    expect(out).toMatch(/^Fark +-3,00$/m);
    expect(out).toContain('Bütün liste');
    expect(out).toMatch(/Eldeki nakit +-$/m);
  });

  it('özel şablonda kapalı bloktan etkilenmez; sıra özet, ürün, kurye, alt metindir', () => {
    const blocks = normalizeBlocks('REPORT', [{ type: 'FOOTER', enabled: true, options: { lines: ['Alt metin'] } }, { type: 'SUMMARY' }, { type: 'TITLE', enabled: false }]);
    const out = text('REPORT', data({ sections: ['COURIERS', 'SUMMARY', 'PRODUCTS'] }), 42, blocks);
    const order = ['Bütün şube', 'Tutarlar', 'Ürün satışları', 'Kurye özeti', 'Alt metin'].map(x => out.indexOf(x));
    expect(order.every(i => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(out).not.toContain('Kategorilere göre ürünler');
  });

  it('boş bölüm boş olduğunu yazar, başlıklar seçilen dildedir, ürün adı çevrilmez', () => {
    const empty = { ...couriers, rows: [], totals: { ...courier, delivered: 0, currencyTotals: [] } };
    expect(text('REPORT', data({ couriers: empty }), 42)).toContain('Bu aralıkta teslimat yok.');
    const out = text('REPORT', data({ language: 'ru' }), 42);
    expect(out).toContain('Product sales');
    expect(out).toContain('40 x Latte');
    expect(out).toContain('Platform courier');
    expect(out).not.toContain('Ürün satışları');
  });
});

describe('rapor fişinde para birimi', () => {
  const item = { unit: 'PIECE' as const, treatQuantity: 0, returnedQuantity: 1, options: [{ group: 'Süt', name: 'Yulaf', quantity: 2, total: 2_000 }] };
  const bridge = { items: 20_000, returned: 9_000, service: 2_000, nonRevenue: 500, revenue: 12_500, difference: 0 };
  const count = { delivered: 2, failed: 1, active: 0 };
  const amounts = { total: 90_000, cash: 40_000, card: 30_000, online: 20_000, returnedTotal: 5_000, cashOnHand: 40_000, cashHandedOver: 0 };
  const one = (currency: string, extra: Partial<ReportReceiptData> = {}): ReportReceiptData => ({ ...sampleReport(), title: 'X · Ara rapor', summary: [{ label: 'Toplam ciro', value: '125,00 ' + currency }],
    currency, showUnit: currency !== 'TRY', sections: ['SUMMARY', 'PRODUCTS', 'COURIERS'], language: 'tr',
    products: { currency, currencies: [currency], pieces: 3, kg: 0, reconcile: bridge, currencyTotals: [],
      categories: [{ name: 'Kahve', pieces: 3, kg: 0, total: 20_000, returnedTotal: 9_000, net: 11_000, products: [{ ...item, name: 'Latte', quantity: 3, total: 20_000, returnedTotal: 9_000, net: 11_000 }] }] },
    couriers: { currency, currencies: [currency], rows: [{ kind: 'MEMBER', index: 1, name: 'Ahmet Kaya', averageMinutes: 30, ...count, ...amounts }], totals: { ...count, ...amounts, currencyTotals: [] } }, ...extra });
  const none = { total: null, cash: null, card: null, online: null, returnedTotal: null, cashOnHand: null, cashHandedOver: null };
  const mixed = (extra: Partial<ReportReceiptData> = {}): ReportReceiptData => one('EUR', { currency: null,
    summary: [{ label: 'Toplam ciro (EUR)', value: '125,00 EUR' }, { label: 'Toplam ciro (TL)', value: '250,00 TL' }],
    categories: [{ name: 'Kahve', quantity: 3, total: null }], payments: [{ name: 'Nakit', quantity: 2, total: null }],
    products: { currency: null, currencies: ['EUR', 'TRY'], pieces: 3, kg: 0,
      reconcile: { items: null, returned: null, service: null, nonRevenue: null, revenue: null, difference: null },
      currencyTotals: [{ currency: 'EUR', net: 11_000, ...bridge }, { currency: 'TRY', net: 25_000, ...bridge, items: 25_000, returned: 0, revenue: 26_700, difference: 200 }],
      categories: [{ name: 'Kahve', pieces: 3, kg: 0, total: null, returnedTotal: null, net: null,
        products: [{ ...item, name: 'Latte', quantity: 3, total: null, returnedTotal: null, net: null, options: [{ ...item.options[0], total: null }] }] }] },
    couriers: { currency: null, currencies: ['EUR', 'TRY'], rows: [{ kind: 'MEMBER', index: 1, name: 'Ahmet Kaya', averageMinutes: 30, ...count, ...none }],
      totals: { ...count, ...none, currencyTotals: [{ currency: 'EUR', ...amounts }, { currency: 'TRY', ...amounts, total: 70_000 }] } }, ...extra });

  it('avro fişinde başlıklar birimi yazar, lira fişinde yazmaz', () => {
    const euro = text('REPORT', one('EUR'), 42);
    for (const head of ['Kategorilere göre ürünler (EUR)', 'Ödeme türleri (EUR)', 'Ürün satışları (EUR)', 'Kurye özeti (EUR)']) expect(euro.split('\n')).toContain(head);
    expect(euro).not.toMatch(/\bTL\b|₺/);
    const lira = text('REPORT', one('TRY'), 42);
    expect(lira).not.toContain('(TL)');
    expect(lira.replaceAll('TRY', 'EUR')).toBe(euro.replaceAll(' (EUR)', ''));
    // İşletme avroya geçtiyse eski lira satışın fişi birimi açık yazar.
    expect(text('REPORT', one('TRY', { showUnit: true }), 42)).toContain('Ürün satışları (TL)');
  });

  it.each([32, 42, 48])('karışık birimde adet ve birim başına toplam basılır (%s sütun)', (columns) => {
    const doc = renderReceipt('REPORT', defaultBlocks('REPORT'), mixed(), columns);
    expect(doc.lines.every(l => (l.text ?? '').length <= columns)).toBe(true);
    const out = documentToText(doc);
    expect(out).toMatchSnapshot();
    expect(out).toMatch(/^3 x Latte$/m);
    expect(out).toMatch(/^Toplam \(EUR\) +110,00$/m);
    expect(out).toMatch(/^Toplam \(TL\) +250,00$/m);
    expect(out).toMatch(/^Ahmet Kaya$/m);
    expect(out).toMatch(/^Toplam \(EUR\) +900,00$/m);
    expect(out).not.toMatch(/null|NaN/);
    expect(out.replace(/\s+/g, ' ').split('Birden çok para birimi var, tutarlar toplanmaz.')).toHaveLength(2);
  });

  it('not her fiş dilinde yazılır', () => {
    for (const [language, note] of [['tr', 'tutarlar toplanmaz'], ['en', 'amounts are not added up'], ['nl', 'niet opgeteld'], ['uz', "qo'shilmaydi"], ['ru', 'amounts are not added up']])
      for (const section of ['PRODUCTS', 'COURIERS', 'SUMMARY'] as const)
        expect(text('REPORT', mixed({ language, sections: [section] }), 42).replace(/\s+/g, ' ')).toContain(note);
  });
});

describe('sütunlu satırlarda büyük tutar kesilmez', () => {
  const report: ReportReceiptData = { ...sampleReport(),
    categories: [{ name: 'Kategorisiz', quantity: 109.92, total: 100_389_830 }, { name: 'Sıcak içecekler', quantity: 12_345.125, total: 123_456_789_01 }, { name: 'Çay', quantity: 1, total: 100 }],
    payments: [{ name: 'Kredi kartı', total: 103_145_275 }, { name: 'Nakit', total: -103_145_275 }] };
  const bill = { ...sampleBill(), taxes: [{ rateBp: 1000, base: 112_233_445, tax: 11_223_344 }] };
  bill.lines = [{ ...bill.lines[0], unitPrice: 112_233_445, total: 224_466_890 }];

  it.each([32, 42, 48])('%s sütunda tutarın tamamı basılır, satır taşmaz', (columns) => {
    for (const size of [26, 34, 60]) {
      const sized = (kind: ReceiptKind) => normalizeBlocks(kind, defaultBlocks(kind).filter(b => b.enabled).map(b => ({ ...b, size })));
      for (const [kind, data, amounts] of [
        ['REPORT', report, ['1.003.898,30', '123.456.789,01', '12345,125', '1.031.452,75', '-1.031.452,75']],
        ['BILL', bill, ['1.122.334,45', '2.244.668,90', '112.233,44', '1.234.567,89']],
      ] as const) {
        const { lines } = renderReceipt(kind, sized(kind), data, columns);
        const out = lines.map(l => l.text ?? '').join('\n');
        if (size === 26) {
          for (const amount of amounts) expect(out).toMatch(new RegExp(`(^|\\s)${amount.replace(/\./g, '\\.')}(\\s|$)`, 'm'));
          expect(lines.every(l => (l.text ?? '').length <= columns)).toBe(true);
        }
        // Büyük puntoda satıra sığmayan tutar alt satıra bölünür, hanesi kaybolmaz.
        else for (const amount of amounts) expect(out.replace(/\s/g, '')).toContain(amount);
      }
    }
  });

  it('sığan satırların düzeni değişmez, uzun tutar sağ kenarda kalır', () => {
    const out = text('REPORT', report, 42).split('\n');
    expect(out).toContain('Çay                  %0      1        1,00');
    expect(out.find(l => l.startsWith('Kategorisiz'))).toMatch(/^Kategorisiz +%1 109,92 1\.003\.898,30$/);
    expect(out.find(l => l.startsWith('Kategorisiz'))).toHaveLength(42);
  });
});

describe('ödeme türlerinde brüt, iade ve net', () => {
  const lines = (d: ReportReceiptData, columns: 32 | 42 | 48) =>
    documentToText(renderReceipt('REPORT', defaultBlocks('REPORT'), d, columns)).split('\n').map((l) => l.replace(/ {2,}/g, ' ').trim());
  it.each([32, 42, 48] as const)('%s sütunda iade ve tahsil edilmeyen tutar düşülür, satırlar nete ulaşır', (columns) => {
    const out = lines({ ...sampleReport(), refunds: [{ name: 'Nakit', total: 20_000 }, { name: 'Kredi kartı', total: 62_000 }], uncollected: 100_000 }, columns);
    expect(out).toEqual(expect.arrayContaining(['Brüt toplam 19.820,00', 'İade: Nakit -200,00', 'İade: Kredi kartı -620,00', 'Ödenmez ve puan -1.000,00', 'Net ödeme 18.000,00']));
  });
  it('iade yoksa net satırı basılmaz', () => {
    expect(lines(sampleReport(), 42).join('\n')).not.toMatch(/Net ödeme|İade:/);
  });
});
