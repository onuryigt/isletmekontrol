/**
 * Kardo üstünlük turu, rapor2: ikram maliyeti, silinenlerde personel × gün,
 * saatlik eksen ve pay, gün başına Excel, kanal payları, seçim grupları yapı
 * raporu, gelir kaynakları, sadakat puanıyla satışlar.
 */
import { Prisma } from '@prisma/client';

jest.mock('../modules/module-state', () => ({ isModuleEnabled: jest.fn() }));
// Ürün maliyetinin kendisi product-cost.spec.ts'te ve urun-maliyeti.e2e-spec.ts'te sınanır.
jest.mock('./product-cost-data', () => ({ loadCostParts: jest.fn() }));

import { isModuleEnabled } from '../modules/module-state';
import { PosStaffAccountReportsService } from '../pos/pos5-reports.service';
import { optionGroups } from './option-reports';
import { loadCostParts } from './product-cost-data';
import { SalesDepthService } from './sales-depth.service';

const reports = new SalesDepthService(null as never, null as never);
const day = '2026-01-03';
const scope = { period: { fromDay: day, toDay: day }, branches: [{ id: 'şube', currency: 'TRY' }], branchIds: ['şube'] };
type Rows = Record<string, unknown>[];
const ctx = (q: object, route: (text: string) => Rows) => ({
  accountId: 'hesap', access: { isOwner: true, moduleBlockedAt: () => false }, q, scope, limit: 20, offset: 0, money: { currency: 'TRY', currencies: ['TRY'] },
  // Para birimi denetimi raporun kendi sorgusu değildir: kayıtlı satış yok sayılır, ayar geçerlidir.
  tx: { $queryRaw: jest.fn(async ({ text }: { text: string }) => (text.includes('BTRIM(s.currency)') ? [] : route(text))), channelSettlement: { findMany: jest.fn(async () => []) } },
}) as never;

describe('ikram: reçete maliyeti ve kapsama', () => {
  const parts = [
    { label: 'Çay', quantity: 2, value: 2000, receipts: 2 },
    { label: 'Kek', quantity: 1, value: 5000, receipts: 1 },
  ];
  const line = { businessId: 'b', treat: true, isReturn: false, taxed: true, revenue: 0, base: 0, restock: false };

  it('stok açıkken maliyeti bilinen kalemleri toplar, kapsamayı gösterir', async () => {
    (isModuleEnabled as jest.Mock).mockResolvedValue(true);
    (loadCostParts as jest.Mock).mockResolvedValue({ basis: undefined, parts: [
      { ...line, label: 'Çay', name: 'Çay', productKey: 'p1', lines: 2, quantity: 2, unit: { cost: new Prisma.Decimal(300) } },
      { ...line, label: 'Kek', name: 'Kek', productKey: 'p2', lines: 1, quantity: 1, unit: { cost: null, reason: 'NO_RECIPE' } },
    ] });
    const r = await reports['treats'](ctx({}, () => parts));
    expect(r.columns.map((c) => c.key)).toEqual(['label', 'quantity', 'value', 'cost', 'coverage', 'receipts', 'share']);
    expect(r.rows).toEqual([
      expect.objectContaining({ label: 'Kek', cost: null, coverage: '0/1' }),
      expect.objectContaining({ label: 'Çay', cost: 600, coverage: '2/2', receipts: 2 }),
    ]);
    expect(r.cards?.find((c) => c.key === 'coverage')?.value).toBe('2/3 kalem');
    expect(r.cards?.find((c) => c.key === 'cost')).toMatchObject({ value: 600, hint: expect.stringContaining('daha yüksek') });
  });

  it('stok kapalıyken maliyet sütunu yok, not yol gösterir', async () => {
    (isModuleEnabled as jest.Mock).mockResolvedValue(false);
    const r = await reports['treats'](ctx({}, () => parts));
    expect(r.columns.map((c) => c.key)).not.toContain('cost');
    expect(r.notes?.join(' ')).toContain('stok modülü');
  });
});

it('silinenler personel × gün: hücrede tutar, altında kalem, tıklayınca o günün silmeleri', async () => {
  const r = await reports['removed'](ctx({ groupBy: 'matrix', from: '2026-01-02', to: day }, (text) =>
    text.includes('GROUP BY r.removed_by_ref')
      ? [
          { ref: 'ali', name: 'Ali', k: '2026-01-02', n: 2, total: 3000 },
          { ref: 'ali', name: 'Ali', k: day, n: 1, total: 500 },
          { ref: null, name: 'Silen bilgisi yok', k: day, n: 1, total: 100 },
        ]
      : [{ n: 4, total: 3600, waste: 0, kitchen: 0, receipts: 3 }]));
  expect(r.columns.map((c) => c.key)).toEqual(['label', 'b_2026-01-02', `b_${day}`, 'count', 'total']);
  expect(r.rows[0]).toMatchObject({ label: 'Ali', 'b_2026-01-02': 3000, 'pair_b_2026-01-02': 2, total: 3500, count: 3 });
  expect((r.rows[0]._cells as Record<string, unknown>)[`b_${day}`]).toEqual({ slug: 'removed', params: { staff: 'ali', from: day, to: day } });
  expect(r.rows[1]._cells).toEqual({});
  expect(r.totals).toMatchObject({ 'b_2026-01-02': 3000, [`b_${day}`]: 600 });
  expect(r.cards?.find((c) => c.key === 'worst')?.value).toBe('2026-01-02');
});

it('saatlik eksen iş gününün başladığı saatten döner, her saatin payı yazılır', async () => {
  const r = await reports['matrix'](ctx({ bucket: 'hour', dim: 'channel' }, (text) =>
    text.includes('day_cutoff_hour') ? [{ h: 5 }] : [{ d: 'Salon', k: '05', v: 300, units: 0, revenue: 0 }, { d: 'Salon', k: '23', v: 100, units: 0, revenue: 0 }]));
  const hours = r.columns.filter((c) => c.key.startsWith('b_')).map((c) => c.key);
  expect(hours[0]).toBe('b_05');
  expect(hours[hours.length - 1]).toBe('b_04');
  expect(r.rows[0]).toMatchObject({ share_b_05: 75, share_b_23: 25 });
  expect(r.notes?.join(' ')).toContain("05:00'dan");
});

it('gün başına Excel: ilk sayfa bütün günler, sonra yalnız satış olan günler', () => {
  const sheets = reports['daySheets']({
    columns: [{ key: 'label', label: 'Ürün', kind: 'text' }, { key: 'b_2026-01-02', label: '2026-01-02', kind: 'money' }, { key: `b_${day}`, label: day, kind: 'money' }, { key: 'total', label: 'Toplam', kind: 'money' }],
    rows: [{ label: 'Çay', 'b_2026-01-02': 1500, 'pair_b_2026-01-02': 3, [`b_${day}`]: 0 }],
  } as never);
  expect(sheets.map((s) => s.name)).toEqual(['Bütün günler', '2026-01-02']);
  expect(sheets[0].rows[0]).toEqual(['Ürün', '2026-01-02 adet', '2026-01-02 tutar (TL)', `${day} adet`, `${day} tutar (TL)`]);
  expect(sheets[1].rows).toEqual([['Ürün', 'Adet', 'Tutar (TL)'], ['Çay', 3, 15]]);
});

it('kanal payları: salon, gel-al, self servis, pazaryeri ve komisyonsuz paket; yığılmış günlük grafik', async () => {
  const r = await reports['channels'](ctx({ from: day, to: day }, (text) => {
    if (text.includes('Kanal bilgisi yok')) return [{ label: 'yemeksepeti', market: true, receipts: 2, net: 4000, commission: 800 }];
    if (text.includes('AS k,')) return [{ k: day, g: 'hall', net: 10000 }, { k: day, g: 'market', net: 4000 }];
    return [
      { g: 'hall', receipts: 5, guests: 9, net: 10000, commission: 0 },
      { g: 'self', receipts: 2, guests: 0, net: 2000, commission: 0 },
      { g: 'market', receipts: 2, guests: 0, net: 4000, commission: 800 },
      { g: 'own', receipts: 1, guests: 0, net: 4000, commission: 0 },
    ];
  }));
  expect(r.rows.map((x) => x.label)).toEqual(['Salon (masada)', 'Self servis (kiosk, QR)', 'Paket · pazaryeri', 'Paket · komisyonsuz']);
  expect(r.rows[2]).toMatchObject({ share: 20, commission: 800, after: 3200 });
  expect(r.cards?.find((c) => c.key === 'delivery')?.value).toBe(40);
  expect(r.chart).toMatchObject({ stacked: true, labels: [day] });
  expect(r.chart?.series.map((s) => s.name)).toEqual(['Salon (masada)', 'Self servis (kiosk, QR)', 'Paket · pazaryeri', 'Paket · komisyonsuz']);
  expect(r.sections?.[0].rows[0]).toMatchObject({ type: 'Pazaryeri', after: 3200 });
});

it('seçim grupları: dönem kullanımı istenmezse tarihsiz yapı raporu', async () => {
  const query = jest.fn(async () => [{ id: 'g', name: 'Boy', type: 'required', products: 2, options: 3, quantity: 0, lines: 0, extra: 0, active: true }]);
  const r = await optionGroups({ tx: { $queryRaw: query } as never, where: Prisma.sql`TRUE`, businessIds: ['b'], limit: 20, usage: false });
  expect(r.columns.map((c) => c.key)).not.toEqual(expect.arrayContaining(['quantity']));
  expect(r.cards?.map((c) => c.key)).not.toContain('idle');
  expect(JSON.stringify((query.mock.calls[0] as unknown[])[0])).toContain('WHERE FALSE');
});

it('gelir kaynakları: satış ekranı, cari tahsilatı, cariye yazılan, puan ve abonelik satırı', async () => {
  const section = await reports['revenueSources'](ctx({}, (text) =>
    text.includes('pos_account_entries') ? [{ n: 2, amount: 3000 }] : [{ k: 'pos', receipts: 4, amount: 9000 }, { k: 'account', receipts: 1, amount: 1500 }, { k: 'points', receipts: 1, amount: 200 }]),
    { fromDay: day, toDay: day } as never, Prisma.sql`TRUE`);
  expect(section.rows.map((r) => [r.label, r.amount])).toEqual([
    ['Satış ekranı tahsilatı', 9000],
    ['Cari tahsilatı', 3000],
    ['Cariye yazılan (alınmadı)', 1500],
    ['Puanla ödenen', 200],
    ['Paket abonelik', 0],
  ]);
});

it('sadakat puanıyla satışlar: puan ve indirim kalemlere tutarına göre paylaşılır', async () => {
  const tx = {
    business: { findUnique: async () => ({ id: 'b', name: 'İşletme', timezone: 'Europe/Istanbul' }) },
    branch: { findMany: async () => [{ id: 'şube', businessId: 'b', name: 'Merkez' }] },
    loyaltyTransaction: { findMany: async () => [{ saleId: 's1', points: -30, amount: 600, createdAt: new Date('2026-01-03T10:00:00Z'), branchId: 'şube' }] },
    saleItem: { findMany: async () => [
      { saleId: 's1', name: 'Latte', category: 'Kahve', quantity: new Prisma.Decimal(2), total: 2000, productKey: 'p1', categoryId: null },
      { saleId: 's1', name: 'Kurabiye', category: 'Tatlı', quantity: new Prisma.Decimal(1), total: 1000, productKey: 'p2', categoryId: null },
    ] },
    sale: { findMany: async () => [{ id: 's1', receiptNo: '42', externalId: 'x' }] },
  };
  const svc = new PosStaffAccountReportsService({ run: (_: unknown, fn: (t: unknown) => unknown) => fn(tx) } as never);
  const r = await svc.loyaltyPointSales({ coversBranch: () => true } as never, { businessId: 'b', from: day, to: day } as never);
  expect(r.rows.map((x) => [x.name, x.quantity, x.points, x.discount, x.ticketNumber])).toEqual(expect.arrayContaining([
    ['Latte', 2, 20, 400, '42'],
    ['Kurabiye', 1, 10, 200, '42'],
  ]));
  expect(r.totals).toMatchObject({ points: 30, discount: 600, receipts: 1, quantity: 3 });
  expect(r.products[0]).toMatchObject({ name: 'Latte', points: 20, receipts: 1 });
});
