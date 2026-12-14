import { SalesDepthService } from './sales-depth.service';

const reports = new SalesDepthService(null as never, null as never);
const day = '2026-01-03';
const scope = { period: { fromDay: day, toDay: day }, branches: [{ id: 'şube' }], branchIds: ['şube'] };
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

it.each(['ledger', 'branches'] as const)('%s cari satışı ödeme sütunlarında gösterir', async key => {
  const r = await reports[key](ctx({}, [{ k: 'şube', method: 'ACCOUNT', amount: 5000 }]));
  expect(r.columns.map(c => c.key)).toContain('pay_ACCOUNT');
  expect(r.rows[0].pay_ACCOUNT).toBe(5000);
});

it('açık masada kapanış ve süre boş, kartın kapsamı kapanan adisyonlardır', async () => {
  const r = await reports['tableHistory'](ctx({}, [{ status: 'OPEN', closed: '2026-01-03 10:15', minutes: 0 }]));
  expect(r.rows[0]).toMatchObject({ closed: null, minutes: null });
  expect(r.cards?.find(c => c.key === 'receipts')?.label).toBe('Kapanan adisyon');
});

it.each(['name', 'reason'])('eski fişin indirim kaynağını yalnız aynı hesabın aynı fişinden okur (%s)', async groupBy => {
  const query = jest.fn().mockResolvedValue([]);
  await reports['discounts']({ q: { groupBy }, scope, tx: { $queryRaw: query } } as never);
  const sql = query.mock.calls[0][0].text;
  expect(sql).toContain('i.account_id = s.account_id');
  expect(sql).toContain('i.sale_id = s.id');
  expect(sql).toContain('i.discount_' + groupBy);
});
