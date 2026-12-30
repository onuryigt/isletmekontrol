/** POS-6: etiket düzeni (A4 3×8, 60×40) ve barkod kodlaması. */
import { inflateSync } from 'node:zlib';

import { A4, barcodeModules, barRuns, CODE128_PATTERNS, encodeCode128, encodeEan13, isEan13, LABEL_60x40, labelLayout, labelSlots, labelsPdf, pageCount } from './labels';

describe('etiket düzeni', () => {
  it('A4: 3 sütun × 8 satır, soldan sağa; 25. etiket ikinci sayfanın başı', () => {
    const s = labelSlots('A4', 26);
    expect(s).toHaveLength(26);
    expect(s[0]).toEqual({ page: 0, x: 0, y: 0, w: A4.width / 3, h: A4.height / 8 });
    expect(s[1].x).toBeCloseTo(198.43, 2);
    expect(s[2].x).toBeCloseTo(396.85, 2);
    expect(s[3]).toMatchObject({ page: 0, x: 0 });
    expect(s[3].y).toBeCloseTo(105.24, 2);
    expect(s[23].x + s[23].w).toBeCloseTo(A4.width, 5);
    expect(s[23].y + s[23].h).toBeCloseTo(A4.height, 5);
    expect(s[24]).toMatchObject({ page: 1, x: 0, y: 0 });
    expect(pageCount('A4', 24)).toBe(1);
    expect(pageCount('A4', 25)).toBe(2);
    expect(pageCount('A4', 0)).toBe(0);
  });

  it('60×40: sayfa başına bir etiket (mm → pt)', () => {
    const s = labelSlots('60x40', 3);
    expect(s.map((x) => x.page)).toEqual([0, 1, 2]);
    expect(LABEL_60x40.width).toBeCloseTo(170.08, 2);
    expect(LABEL_60x40.height).toBeCloseTo(113.39, 2);
    expect(pageCount('60x40', 3)).toBe(3);
  });
});

describe('barkod', () => {
  it('Code 128 tablosu: her desen 11 modül, bitiş 13', () => {
    expect(CODE128_PATTERNS).toHaveLength(107);
    for (const p of CODE128_PATTERNS.slice(0, 106)) expect([...p].reduce((a, c) => a + Number(c), 0)).toBe(11);
    expect([...CODE128_PATTERNS[106]].reduce((a, c) => a + Number(c), 0)).toBe(13);
  });

  it('Code 128 B: başlangıç + karakterler + sağlama + bitiş', () => {
    const m = encodeCode128('PJJ123C');
    expect(m.length).toBe(11 * (1 + 7 + 1) + 13);
    expect(m.startsWith('11010010000')).toBe(true); // START B
    expect(m.endsWith('1100011101011')).toBe(true); // STOP
    expect(() => encodeCode128('çay')).toThrow();
  });

  it('EAN-13: 95 modül, korumalar; geçersiz sağlama reddedilir', () => {
    expect(isEan13('8690000000012')).toBe(true);
    expect(isEan13('8690000000017')).toBe(false);
    const m = encodeEan13('4006381333931');
    expect(m).toHaveLength(95);
    expect(m.slice(0, 3)).toBe('101');
    expect(m.slice(45, 50)).toBe('01010');
    expect(m.slice(92)).toBe('101');
    // 4 → LGLLGG; ilk sol hane 0 (L) = 0001101
    expect(m.slice(3, 10)).toBe('0001101');
    expect(barcodeModules('8690000000012')?.kind).toBe('EAN13');
    expect(barcodeModules('8690000000017')?.kind).toBe('CODE128');
    expect(barcodeModules('IK-000123')?.kind).toBe('CODE128');
    expect(barcodeModules(null)).toBeNull();
    expect(barRuns('0110111')).toEqual([[1, 2], [4, 3]]);
  });

  it('PDF üretilir (sayfa sayısı düzene uyar)', async () => {
    const item = { name: 'Kuru kayısı (Malatya)', price: 42_000, saleUnit: 'KG', barcode: '8690000000017', code: null, currency: 'TRY' };
    const a4 = await labelsPdf(Array.from({ length: 25 }, () => item), 'A4');
    expect(a4.subarray(0, 5).toString()).toBe('%PDF-');
    expect((a4.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length).toBe(2);
    const small = await labelsPdf([item, { ...item, barcode: 'ABC-1', saleUnit: 'PIECE' }], '60x40');
    expect((small.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length).toBe(2);
  });
});

describe('serbest ölçü ve yön', () => {
  const item = { name: 'Kuru kayısı (Malatya) büyük boy', price: 142_000, saleUnit: 'KG', barcode: '8690000000012', code: null, currency: 'TRY' };
  const box = (pdf: Buffer) => /\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(pdf.toString('latin1'))!.slice(1).map(Number);
  const pages = (pdf: Buffer) => (pdf.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length;

  it('sayfa etiketin ölçüsündedir ve etiket başına bir sayfa açılır', async () => {
    for (const size of ['20x20', '40x20', '58x30', '150x100', '20x150'] as const) {
      for (const orientation of ['HORIZONTAL', 'VERTICAL'] as const) {
        const pdf = await labelsPdf([item, { ...item, barcode: null, code: 'KYS' }], size, undefined, orientation);
        const [w, h] = size.split('x').map((n) => (Number(n) * 72) / 25.4);
        expect(pages(pdf)).toBe(2);
        expect(box(pdf)[0]).toBeCloseTo(w, 1);
        expect(box(pdf)[1]).toBeCloseTo(h, 1);
      }
    }
    expect(pageCount('58x30', 3)).toBe(3);
    expect(labelSlots('58x30', 2)[1]).toMatchObject({ page: 1, x: 0, y: 0 });
  });

  it('içerik etiketin dışına taşmaz', () => {
    for (const [w, h] of [[20, 20], [40, 20], [20, 40], [58, 30], [150, 20], [60, 40]]) {
      const pt = { w: (w * 72) / 25.4, h: (h * 72) / 25.4 };
      const l = labelLayout(pt.w, pt.h, { name: true, price: true, unitPrice: true, barcode: true });
      expect(l.pad * 2 + l.name + l.price + l.unitPrice + l.minBar + l.barText).toBeLessThanOrEqual(pt.h + 0.001);
    }
  });

  it('dört yazının boyutu ayrı ayarlanır; büyüyen yazı etiketi taşırmaz, uzun fiyat ene sığar', async () => {
    const all = { name: true, price: true, unitPrice: true, barcode: true };
    const mm = 72 / 25.4;
    const plain = labelLayout(58 * mm, 60 * mm, all), big = labelLayout(58 * mm, 60 * mm, all, { name: 100, price: 200, unitPrice: 50, barcode: 100 });
    expect(big.price / big.name).toBeCloseTo((2 * plain.price) / plain.name, 5);
    expect(big.unitPrice / big.name).toBeCloseTo(plain.unitPrice / plain.name / 2, 5);
    for (const [w, h] of [[20, 20], [150, 20], [60, 40]]) {
      const l = labelLayout(w * mm, h * mm, all, { name: 200, price: 200, unitPrice: 200, barcode: 200 });
      expect(l.pad * 2 + l.name + l.price + l.unitPrice + l.minBar + l.barText).toBeLessThanOrEqual(h * mm + 0.001);
    }
    const sizes = (pdf: Buffer) => {
      const raw = pdf.toString('latin1'), out: number[] = [];
      for (const m of raw.matchAll(/stream\n/g)) {
        try { for (const f of inflateSync(pdf.subarray(m.index + 7)).toString('latin1').matchAll(/\/F\d+ ([\d.]+) Tf/g)) out.push(Number(f[1])); } catch { /* yazı tipi akışı */ }
      }
      return out;
    };
    const piece = { ...item, price: 1_000, saleUnit: 'PIECE' };
    for (const size of ['A4', '60x40'] as const) {
      const before = sizes(await labelsPdf([piece], size)), after = sizes(await labelsPdf([piece], size, all, 'HORIZONTAL', { name: 100, price: 50, unitPrice: 100, barcode: 100 }));
      expect(before[1] / before[0]).toBeCloseTo(2, 2);
      expect(after[1] / after[0]).toBeCloseTo(1, 2);
    }
    // 1.234.567,89 ₺ / kg iki kat boyda ene sığmaz: yalnız fiyat küçülür.
    const long = sizes(await labelsPdf([{ ...item, price: 123_456_789 }], '60x40', all, 'HORIZONTAL', { name: 100, price: 200, unitPrice: 100, barcode: 100 }));
    expect(long[1] / long[0]).toBeLessThan(3);
  });

  it('60×40 ve A4 bugünkü ölçülerle çizilir; A4 yönden etkilenmez', async () => {
    const all = { name: true, price: true, unitPrice: true, barcode: true };
    expect(labelLayout(LABEL_60x40.width, LABEL_60x40.height, all).scale).toBe(1);
    const content = (pdf: Buffer) => pdf.toString('latin1').replace(/\(D:\d{14}Z\)|\/ID \[[^\]]*\]/g, '');
    const upright = content(await labelsPdf([item], 'A4', all, 'VERTICAL'));
    // Belge oluşturulduğu saniyeyi de taşır: iki belge ayrı saniyeye düşse de içerik aynıdır.
    const second = Math.floor(Date.now() / 1000);
    while (Math.floor(Date.now() / 1000) === second) await new Promise((done) => setTimeout(done, 20));
    expect(content(await labelsPdf([item], 'A4', all))).toBe(upright);
  });
});
