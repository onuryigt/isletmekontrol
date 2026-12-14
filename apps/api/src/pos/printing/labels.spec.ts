/** POS-6: etiket düzeni (A4 3×8, 60×40) ve barkod kodlaması. */
import { A4, barcodeModules, barRuns, CODE128_PATTERNS, encodeCode128, encodeEan13, isEan13, LABEL_60x40, labelSlots, labelsPdf, pageCount } from './labels';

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
    const item = { name: 'Kuru kayısı (Malatya)', price: 42_000, saleUnit: 'KG', barcode: '8690000000017', code: null };
    const a4 = await labelsPdf(Array.from({ length: 25 }, () => item), 'A4');
    expect(a4.subarray(0, 5).toString()).toBe('%PDF-');
    expect((a4.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length).toBe(2);
    const small = await labelsPdf([item, { ...item, barcode: 'ABC-1', saleUnit: 'PIECE' }], '60x40');
    expect((small.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length).toBe(2);
  });
});
