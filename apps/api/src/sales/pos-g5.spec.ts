import { Access } from '../access/access';
import { PrismaService } from '../db/prisma.service';
import { PosStaffAccountReportsService } from '../pos/pos5-reports.service';
import { SalesDepthService } from './sales-depth.service';
import { SalesReportsService } from './sales-reports.service';
import { withDraftTickets } from './receipt-integrity';

const access = { accountId: 'hesap', coversBranch: () => true } as unknown as Access;
function setup() {
  const query = jest.fn().mockResolvedValue([{}]);
  const tx = {
    // Para birimi denetimi ayrı yanıtlanır; `query` sırası raporun kendi sorgularıdır.
    $executeRaw: async () => 0,
    $queryRaw: (q: { text: string }) => (q.text.includes('AS w, s.currency') ? Promise.resolve([]) : query(q)),
    business: { findUnique: async () => ({ id: 'işletme', timezone: 'Europe/Istanbul' }) },
    branch: { findMany: async () => [{ id: 'şube', archivedAt: null, timezone: null, dayCutoffHour: null, salesTarget: null, business: { timezone: 'Europe/Istanbul', archivedAt: null } }] },
    salesReportSettings: { findUnique: async () => null },
  };
  const db = { run: (_: Access, fn: (t: typeof tx) => unknown) => fn(tx) } as unknown as PrismaService;
  const base = { scope: async () => ({ period: { fromDay: '2024-02-03', toDay: '2024-03-03' }, branches: [], branchIds: ['şube'] }) };
  const service = new SalesDepthService(db, base as unknown as SalesReportsService);
  service.now = () => new Date('2024-03-03T09:00:00Z');
  return { query, service, staff: new PosStaffAccountReportsService(db) };
}

describe('G5 · satış raporları', () => {
  it('D·P12/03 personel tüketimi 366. günü sorgudan önce reddeder', async () => {
    await expect(setup().staff.staffConsumption(access, { businessId: 'işletme', from: '2024-01-01', to: '2024-12-31' })).rejects.toThrow('365 gün');
  });

  it.each([
    ['D·R1/03', 'removed', '2024-03-31', 90],
    ['D·R2/07', 'price-changes', '2024-12-31', 365],
    ['D·R4/13', 'discounts', '2024-12-31', 365],
  ] as const)('%s iki uç dahil sınır ekranda ve dosyada aynıdır', async (_, slug, to, limit) => {
    const { service } = setup();
    const q = { from: '2024-01-01', to };
    await expect(service.run(access, slug, q)).rejects.toThrow(limit + ' gün');
    await expect(service.export(access, slug, q)).rejects.toThrow(limit + ' gün');
  });

  it.each([
    ['D·R1/04', 'removed', '2024-02-25'],
    ['D·R2/08', 'price-changes', '2024-03-01'],
    ['X-R08/21', 'table-history', '2024-02-29'],
  ])('%s iş gününden geriye varsayılan dönem', async (_, slug, fromDay) => {
    const { service } = setup();
    expect((await service.run(access, slug, {})).range).toEqual({ fromDay, toDay: '2024-03-03' });
  });

  it('D·R4/11 sebep sayısı uygulama ve görünen grup sayısından bağımsızdır', async () => {
    const { service, query } = setup();
    query.mockResolvedValueOnce([{ label: 'Tür', n: 4, applications: 6, discount: 237 }]).mockResolvedValueOnce([{ n: 2 }]);
    const result = await service.run(access, 'discounts', {});
    expect(result.cards?.find(c => c.key === 'reasons')?.value).toBe(2);
    expect(result.totals?.discount).toBe(237);
  });

  it.each(['category','product'] as const)('X-R04/16–17 %s için 201. seri ve CSV toplamı korunur', async dim => {
    const { query, service } = setup();
    const rows = Array.from({ length: 201 }, (_, n) => ({ d: 'Satır ' + n, k: '2024-03-03', v: 125, units: 1, revenue: 125 }));
    // Sıra: kırılım, fiş denetimi, bir hafta önceyle kıyas (iki sorgu), dışa aktarımda yeniden kırılım.
    query.mockResolvedValueOnce(rows).mockResolvedValueOnce([{}]).mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce(rows);
    const q = { dim, from: '2024-03-03', to: '2024-03-03' };
    const result = await service.run(access, 'matrix', q);
    expect(result.chart?.series[200]).toEqual({ name: 'Satır 200', values: [125] });
    expect(result.totals?.total).toBe(25125);
    const csv = (await service.export(access, 'matrix', q)).body.toString();
    expect(csv).toContain('Satır 200');
    expect(csv).toMatch(/Toplam.*251[,.]25/);
  });

  it('X-R05/25 ortalama seçili günlerin tüm kategorilerini kapsar', async () => {
    const { service, query } = setup();
    query.mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([
      { k:'2024-03-01', d:'Sıcak', v:125 }, { k:'2024-03-02', d:'Sıcak', v:75 }, { k:'2024-03-02', d:'Soğuk', v:60 },
    ]);
    const r = await service.run(access, 'days-side', { days:'2024-03-01,2024-03-02', groupBy:'category' });
    expect(r.cards?.[0].value).toBe(130);
  });

  it('X-R13/09–10 ilk gün geçen hafta, ikinci gün bugün, açık seçimler korunur', async () => {
    const { service } = setup();
    const days = async (q: { day?: string; day2?: string }) => (await service.run(access,'day-compare',q)).columns.slice(2,4).map(c => c.label);
    expect(await days({})).toEqual(['2024-02-25','2024-03-03']);
    expect(await days({ day:'2024-02-20', day2:'2024-02-14' })).toEqual(['2024-02-20','2024-02-14']);
  });

  it('X-R15/23–25 taslak ve fiş kolları hesap ve yetkili şubeyle sınırlıdır', () => {
    const q = withDraftTickets('hesap', ['şube'], 'kanal');
    expect(q.values.filter(v => v === 'hesap')).toHaveLength(2);
    expect(q.values.filter(Array.isArray)).toEqual([['şube'],['şube']]);
    expect(q.text).toContain('l.account_id=t.account_id');
    expect(q.text).toContain('t.sale_id IS NULL');
  });
});
