/** POS-6: fiş şablonu işleyicisi: 42/48 sütun metin çıktısı anlık görüntüleri, ayarlar, kırma, biçimler. */
import { defaultBlocks, escposSize, normalizeBlocks, BlockError, sampleBill, sampleKitchen, sampleLabel, sampleReport, templateSchema, RECEIPT_KINDS } from './receipt-blocks';
import { dateTime, documentToText, money, qty, renderReceipt, tl, wrap } from './receipt-render';
import type { ReceiptBlock, ReceiptKind } from './print-types';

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
