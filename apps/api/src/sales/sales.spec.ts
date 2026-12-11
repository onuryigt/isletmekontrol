import { mappingProblems, mapRows, parseMapping, SalesMapping, tableProblem } from './mapping';
import { isCancelledText, isReturnText, paymentMethodOf } from './normalized';
import { kurus, normalizePush } from './ingest';
import { parseAmount, parseDateTime, parseQuantity, parseTime, wallToUtc } from './parse';

describe('tutar okuma', () => {
  it.each([
    ['1.234,50', ',', 123450],
    ['1234,5', ',', 123450],
    ['₺ 45,00', ',', 4500],
    ['-12,5 TL', ',', -1250],
    ['(12,50)', ',', -1250],
    ['12,50-', ',', -1250],
    ['1,234.50', '.', 123450],
    ['99.9', '.', 9990],
    ['0', ',', 0],
  ] as const)('%s (%s) → %d kuruş', (v, sep, out) => {
    expect(parseAmount(v, sep)).toBe(out);
  });

  it('Excel sayısını doğrudan alır', () => {
    expect(parseAmount(12.345, ',')).toBe(1235);
    expect(parseAmount(-3, ',')).toBe(-300);
  });

  it('okunamayanı reddeder', () => {
    expect(parseAmount('abc', ',')).toBeNull();
    expect(parseAmount('1.2.3', ',')).toBeNull();
    expect(parseAmount('12,5', '.')).toBeNull();
    expect(parseAmount('', ',')).toBeNull();
    expect(parseAmount(1e12, ',')).toBeNull();
  });

  it('miktar', () => {
    expect(parseQuantity('1,5', ',')).toBe(1.5);
    expect(parseQuantity('-2', ',')).toBe(-2);
    expect(parseQuantity(0.2504, ',')).toBe(0.25);
    expect(parseQuantity('x', ',')).toBeNull();
  });
});

describe('tarih okuma', () => {
  it('gün.ay.yıl saat', () => {
    expect(parseDateTime('11.12.2026 13:45', 'DMY')).toEqual({ kind: 'wall', wall: { y: 2026, m: 12, d: 11, hh: 13, mm: 45, ss: 0 }, hasTime: true });
  });

  it('ay/gün/yıl', () => {
    expect(parseDateTime('12/11/2026', 'MDY')).toEqual({ kind: 'wall', wall: { y: 2026, m: 12, d: 11, hh: 0, mm: 0, ss: 0 }, hasTime: false });
  });

  it('ISO saat dilimiyle kesin an verir', () => {
    const r = parseDateTime('2026-12-11T13:45:00+03:00', 'DMY');
    expect(r).toEqual({ kind: 'instant', at: new Date('2026-12-11T10:45:00Z') });
  });

  it('Excel seri günü (kesir saattir)', () => {
    // 46367,5 = 11.12.2026 12:00
    expect(parseDateTime(46367.5, 'DMY')).toEqual({ kind: 'wall', wall: { y: 2026, m: 12, d: 11, hh: 12, mm: 0, ss: 0 }, hasTime: true });
  });

  it('geçersiz günü reddeder', () => {
    expect(parseDateTime('31.02.2026', 'DMY')).toBeNull();
    expect(parseDateTime('dün', 'DMY')).toBeNull();
  });

  it('saat', () => {
    expect(parseTime('9.05')).toEqual({ hh: 9, mm: 5, ss: 0 });
    expect(parseTime(0.75)).toEqual({ hh: 18, mm: 0, ss: 0 });
    expect(parseTime('25:00')).toBeNull();
  });

  it('şubenin saat dilimine göre UTC', () => {
    expect(wallToUtc({ y: 2026, m: 12, d: 11, hh: 13, mm: 0, ss: 0 }, 'Europe/Istanbul').toISOString()).toBe('2026-12-11T10:00:00.000Z');
    expect(wallToUtc({ y: 2026, m: 7, d: 1, hh: 13, mm: 0, ss: 0 }, 'Europe/Berlin').toISOString()).toBe('2026-07-01T11:00:00.000Z');
  });
});

describe('ödeme tipi ve durum', () => {
  it.each([
    ['Nakit', 'CASH'],
    ['KREDİ KARTI', 'CARD'],
    ['Pos', 'CARD'],
    ['Multinet', 'MEAL_CARD'],
    ['Yemek Kartı', 'MEAL_CARD'],
    ['Yemeksepeti', 'ONLINE'],
    ['Getir', 'ONLINE'],
    ['CARD', 'CARD'],
    ['Cari hesap', 'OTHER'],
  ] as const)('%s → %s', (label, method) => {
    expect(paymentMethodOf(label)).toBe(method);
  });

  it('iptal ve iade kelimeleri', () => {
    expect(isCancelledText('İPTAL')).toBe(true);
    expect(isCancelledText('Tamamlandı')).toBe(false);
    expect(isReturnText('İade')).toBe(true);
    expect(isReturnText('Satış')).toBe(false);
  });
});

const IST = 'Europe/Istanbul';
const branches = [
  { id: 'b1', name: 'Kadıköy', timezone: IST },
  { id: 'b2', name: 'Beşiktaş', timezone: IST },
];

const receiptMapping: SalesMapping = {
  rowMode: 'RECEIPT',
  dateOrder: 'DMY',
  decimalSeparator: ',',
  columns: { externalId: 'Fiş No', date: 'Tarih', time: 'Saat', branch: 'Şube', total: 'Tutar', payment: 'Ödeme', status: 'Durum' },
};

describe('fiş satırlı dosya', () => {
  const rows = [
    ['Fiş No', 'Tarih', 'Saat', 'Şube', 'Tutar', 'Ödeme', 'Durum'],
    ['1001', '11.12.2026', '12:30', 'Kadıköy', '150,00', 'Nakit', ''],
    ['1002', '11.12.2026', '13:00', 'beşiktaş', '-40,00', 'Kart', ''],
    ['1003', '11.12.2026', '13:10', 'Kadıköy', '80', 'Multinet', 'İptal'],
    ['', '', '', '', '', '', ''],
    ['1004', 'yarın', '13:10', 'Kadıköy', '80', 'Nakit', ''],
    ['1005', '11.12.2026', '13:10', 'Moda', '80', 'Nakit', ''],
    ['1001', '11.12.2026', '14:00', 'Kadıköy', '10', 'Nakit', ''],
  ];

  it('fişlere çevirir, hatalı satırları listeler', () => {
    const r = mapRows(rows, receiptMapping, { fixedBranchId: null, branches });
    expect(r.rowCount).toBe(6);
    expect(r.sales.map((s) => s.externalId)).toEqual(['1001', '1002', '1003']);
    const [a, b, c] = r.sales;
    expect(a).toMatchObject({ branchId: 'b1', type: 'SALE', status: 'COMPLETED', total: 15000, payments: [{ method: 'CASH', label: 'Nakit', amount: 15000 }] });
    expect(a.soldAt.toISOString()).toBe('2026-12-11T09:30:00.000Z');
    expect(b).toMatchObject({ branchId: 'b2', type: 'RETURN', total: 4000 });
    expect(c).toMatchObject({ status: 'CANCELLED', payments: [{ method: 'MEAL_CARD' }] });
    expect(r.errors).toEqual([
      { row: 6, message: expect.stringContaining('tarih okunamadı') },
      { row: 7, message: expect.stringContaining('"Moda" adında şube yok') },
      { row: 8, message: expect.stringContaining('ikinci kez') },
    ]);
  });

  it('sabit şubeli kaynakta şube sütunu gerekmez', () => {
    const m: SalesMapping = { ...receiptMapping, columns: { externalId: 'Fiş No', date: 'Tarih', total: 'Tutar' } };
    const r = mapRows([['Fiş No', 'Tarih', 'Tutar'], ['9', '2026-12-11 08:00', '10']], m, { fixedBranchId: 'b2', branches });
    expect(r.sales[0]).toMatchObject({ branchId: 'b2', total: 1000, payments: [] });
    expect(mappingProblems(m, ['Fiş No', 'Tarih', 'Tutar'], true)).toEqual([]);
    expect(mappingProblems(m, ['Fiş No', 'Tarih', 'Tutar'], false)).toEqual([expect.stringContaining('Şube')]);
  });
});

describe('ürün satırlı dosya', () => {
  const m: SalesMapping = {
    rowMode: 'ITEM',
    dateOrder: 'DMY',
    decimalSeparator: ',',
    columns: { externalId: 'Adisyon', date: 'Tarih', itemName: 'Ürün', category: 'Grup', quantity: 'Adet', unitPrice: 'Fiyat', lineTotal: 'Tutar', payment: 'Ödeme' },
  };
  const rows = [
    ['Adisyon', 'Tarih', 'Ürün', 'Grup', 'Adet', 'Fiyat', 'Tutar', 'Ödeme'],
    ['A1', '11.12.2026 12:00', 'Latte', 'Kahve', '2', '90', '180', 'Kart'],
    ['A1', '11.12.2026 12:00', 'Kurabiye', 'Tatlı', '1', '45', '', 'Kart'],
    ['A2', '11.12.2026 12:05', 'Latte', 'Kahve', '-1', '90', '-90', 'Nakit'],
    ['A3', '11.12.2026 12:10', 'Çay', 'Sıcak', '1', '20', '20', 'Nakit'],
    ['A3', '11.12.2026 12:10', 'Simit', 'Fırın', 'x', '15', '', 'Nakit'],
  ];

  it('satırları fişe toplar; eksi satır iadedir; hatalı satırı olan fişin tamamı atlanır', () => {
    const r = mapRows(rows, m, { fixedBranchId: 'b1', branches });
    expect(r.sales.map((s) => s.externalId)).toEqual(['A1', 'A2']);
    expect(r.sales[0]).toMatchObject({ type: 'SALE', total: 22500, items: [{ name: 'Latte', quantity: 2, unitPrice: 9000, total: 18000, category: 'Kahve' }, { name: 'Kurabiye', total: 4500 }] });
    expect(r.sales[1]).toMatchObject({ type: 'RETURN', total: 9000, items: [{ quantity: 1, total: 9000 }] });
    expect(r.errors).toEqual([
      { row: 6, message: expect.stringContaining('miktar okunamadı') },
      { row: 5, message: expect.stringContaining('"A3" numaralı fişin hatalı satırı var') },
    ]);
  });

  it('eksik zorunlu sütunları söyler', () => {
    const bad: SalesMapping = { ...m, columns: { externalId: 'Adisyon', date: 'Tarih' } };
    expect(mappingProblems(bad, null, true)).toHaveLength(2);
    expect(mappingProblems(m, ['Adisyon', 'Tarih'], true).some((p) => p.includes('"Ürün" sütunu dosyada yok'))).toBe(true);
  });
});

describe('eşleme ve tablo doğrulama', () => {
  it('eşlemeyi doğrular', () => {
    expect(parseMapping(receiptMapping)).toEqual(receiptMapping);
    expect(parseMapping({ ...receiptMapping, columns: { hacker: 'x' } })).toBeNull();
    expect(parseMapping({ ...receiptMapping, rowMode: 'X' })).toBeNull();
    expect(parseMapping(null)).toBeNull();
  });

  it('tabloyu doğrular', () => {
    expect(tableProblem([['a']])).toMatch(/en az bir veri/);
    expect(tableProblem([['a'], [{}]])).toMatch(/okunamayan/);
    expect(tableProblem([['a'], [1, null, 'x']])).toBeNull();
  });
});

describe('kasa bağlantısı biçimi', () => {
  it('TL → kuruş, eksi toplam iade, ödeme adı tanınır', () => {
    expect(kurus(12.34)).toBe(1234);
    const s = normalizePush(
      {
        externalId: ' X1 ',
        soldAt: '2026-12-11T13:00:00+03:00',
        total: -25.5,
        items: [{ name: 'Su', quantity: -1, unitPrice: 25.5 }],
        payments: [{ method: 'Sodexo', amount: -25.5 }],
      },
      'b1',
    );
    expect(s).toMatchObject({ externalId: 'X1', type: 'RETURN', status: 'COMPLETED', total: 2550, items: [{ quantity: 1, unitPrice: 2550, total: 2550 }], payments: [{ method: 'MEAL_CARD', amount: 2550 }] });
    expect(s.soldAt.toISOString()).toBe('2026-12-11T10:00:00.000Z');
  });
});
