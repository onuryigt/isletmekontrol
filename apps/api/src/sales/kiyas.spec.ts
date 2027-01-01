import { type ReceiptTax, taxParts } from './receipt-integrity';
import { SalesDepthService } from './sales-depth.service';

const reports = new SalesDepthService(null as never, null as never);
const day = '2026-01-03';
const scope = { period: { fromDay: day, toDay: day }, branches: [{ id: 'şube', currency: 'TRY' }], branchIds: ['şube'] };
const ctx = (q: object, rows: object[] = []) => ({
  q, scope, limit: 20, offset: 0, tx: { $queryRaw: jest.fn().mockResolvedValue(rows) },
}) as never;

it('satış olmayan sütunlar zirve günü oluşturmaz', async () => {
  const r = await reports['matrix'](ctx({ dim: 'channel', measure: 'receipts' }));
  expect(r.cards?.find(card => card.key === 'best')?.value).toBeNull();
});

it.each(['daysSide', 'dayCompare'] as const)('%s henüz başlamamış günü karşılaştırmaz', async key => {
  const future = '2026-01-04';
  await expect(reports[key](ctx({ days: future, day, day2: future }, [{}]))).rejects.toThrow(/Gelecek/);
});

function ledgerCtx(receipts: ReceiptTax[], payments: { k: string; method: string; amount: number }[] = []) {
  // Veritabanı gibi: KDV'si kayıtlı fişin toplamı `taxParts` ile, kalanı gün ve oran toplamıyla gelir.
  const plain = receipts.filter((t) => t.tax === null);
  const query = jest.fn(async ({ text }: { text: string }) => {
    if (text.includes('WITH rates AS')) {
      const none = { bp: null as number | null, difference: 0, ownLoose: 0, ownUnknown: 0, ownTax: 0 };
      return receipts.filter((t) => t.tax !== null).flatMap((t) => {
        const f = taxParts(t);
        const unknown = f.parts.reduce((n, p) => n + (p.bp === null ? p.base : 0), 0);
        const own = f.fromReceipt ? { ownLoose: f.difference + unknown, ownUnknown: unknown, ownTax: f.delta } : {};
        return [...f.parts.map((p) => ({ ...none, k: t.k, rate: true, bp: p.bp, gross: p.base + p.tax, vat: p.tax })),
          { ...none, k: t.k, rate: false, gross: t.sign * t.total, vat: f.delta, difference: f.difference, ...own }];
      });
    }
    if (text.includes('AS bp')) {
      const sums = new Map<string, { k: string; day: string; bp: number | null; gross: number }>();
      for (const t of plain) for (const r of t.rates) {
        const id = [t.k, r.bp].join('|');
        const row = sums.get(id) ?? sums.set(id, { k: t.k, day: t.k, bp: r.bp, gross: 0 }).get(id)!;
        row.gross += t.sign * r.gross;
      }
      return [...sums.values()];
    }
    if (text.includes('AS total') && !text.includes('AS receipts')) return plain.map((t) => ({ k: t.k, total: t.sign * t.total }));
    if (text.includes('JOIN sale_payments')) return payments;
    if (text.includes('SELECT COUNT(*)::int AS n')) return [{ n: receipts.length }];
    return [];
  });
  return { q: {}, scope, limit: 20, offset: 0, tx: { $queryRaw: query, posSettings: { findMany: async () => [] }, salesReportSettings: { findUnique: async () => null } } } as never;
}

it.each(['ledger', 'branches'] as const)('%s cari satışı ödeme sütunlarında gösterir', async key => {
  const k = key === 'ledger' ? day : 'şube';
  const r = await reports[key](ledgerCtx(
    [{ k, sign: 1, total: 5000, tax: null, service: 0, rates: [] }],
    [{ k, method: 'ACCOUNT', amount: 5000 }],
  ));
  expect(r.columns.map(c => c.key)).toContain('pay_ACCOUNT');
  expect(r.rows[0].pay_ACCOUNT).toBe(5000);
  expect(r.totals?.pay_ACCOUNT).toBe(5000);
  if (key === 'ledger') expect(r.rows[0]).toMatchObject({ receiptTotal: 5000, paymentTotal: 5000, paymentDifference: 0 });
});

it('fişte KDV yoksa gün ve oran toplamını bir kez yuvarlar, servisi ayrı tutar', async () => {
  const receipts = [
    { k: day, sign: 1, total: 30000, tax: null, service: 0, rates: [{ bp: 1000, gross: 29000, vat: 2637 }] },
    { k: day, sign: 1, total: 15000, tax: null, service: 0, rates: [{ bp: null, gross: 15000, vat: 0 }] },
  ];
  const r = await reports['ledger'](ledgerCtx(receipts));
  expect(r.rows[0]).toMatchObject({
    tax_1000: 2636, tax: 2636, taxBase: 26364, taxDelta: 0, taxUnknown: 15000, unallocated: 1000, receiptTotal: 45000,
  });
  const detail = await reports['ledgerDay'](ledgerCtx(receipts.map(t => ({ ...t, k: 'd' }))));
  for (const report of [r, detail]) expect(report.notes?.join(' ')).toContain('kuruş farkı');
  expect(detail.sections?.[0].rows).toEqual([
    { rate: '%10', base: 26364, tax: 2636 },
    { rate: 'Kalemlere dağılmayan', base: 1000, tax: null },
    { rate: 'Oranı bilinmeyen', base: 15000, tax: null },
  ]);
});

it('iadeyi aynı gün ve orandan düşer, kayıtlı sıfır KDV ile fiş farkını tahmine katmaz', async () => {
  const sale = { k: day, sign: 1, total: 6, tax: null, service: 0, rates: [{ bp: 1000, gross: 6, vat: 1 }] };
  const r = await reports['ledger'](ledgerCtx([
    sale, sale, { ...sale, sign: -1, total: 7, rates: [{ bp: 1000, gross: 7, vat: 1 }] },
    { ...sale, tax: 0 }, { ...sale, k: '2026-01-02' },
  ]));
  expect(r.rows).toMatchObject([
    { day, tax_1000: 1, taxDelta: -1, tax: 0, taxBase: 11, receiptTotal: 11 },
    { day: '2026-01-02', tax_1000: 1, taxDelta: 0, tax: 1, taxBase: 5, receiptTotal: 6 },
  ]);
});

it.each([
  ['option-sales', '2025-12-30', '2025-12-31', 730],
  ['sell-counts', '2025-12-31', '2026-01-01', 731],
  ['items', '2024-12-31', '2025-01-01', 366],
] as const)('%s aralığı iki uç dahil hesaplanır', async (slug, end, over, limit) => {
  const tx = { $executeRaw: async () => 0, $queryRaw: async ({ text }: { text: string }) => text.includes('SELECT COUNT(*)') || text.includes('AS lines') ? [{}] : [] };
  const read = (to: string) => reports['build'](slug, { scope, tx, limit: 20, offset: 0, q: { from: '2024-01-01', to } } as never);
  await expect(read(end)).resolves.toHaveProperty('rows');
  await expect(read(over)).rejects.toThrow(`${limit} gün`);
});

it('açık masada kapanış ve süre boş, kartın kapsamı kapanan adisyonlardır', async () => {
  const r = await reports['tableHistory'](ctx({}, [{ status: 'OPEN', closed: '2026-01-03 10:15', minutes: 0 }]));
  expect(r.rows[0]).toMatchObject({ closed: null, minutes: null });
  expect(r.cards?.find(c => c.key === 'receipts')?.label).toBe('Kapanan adisyon');
});

it.each(['name', 'reason'])('eski fişin indirim kaynağını yalnız aynı hesabın aynı fişinden okur (%s)', async groupBy => {
  const query = jest.fn().mockResolvedValue([]);
  await reports['discounts']({ q: { groupBy }, scope, tx: { $queryRaw: query, salesReportSettings: { findUnique: async () => null } } } as never);
  // İlk sorgu para birimi denetimidir; indirim sorgusu ondan sonra gelir.
  const sql = query.mock.calls.map(([q]) => q.text as string).find((text) => text.includes('AS applications'))!;
  expect(sql).toContain('i.account_id = s.account_id');
  expect(sql).toContain('i.sale_id = s.id');
  expect(sql).toContain('i.discount_' + groupBy);
});
