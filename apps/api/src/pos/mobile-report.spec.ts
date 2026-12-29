import { Prisma } from '@prisma/client';
import type { Tx } from '../db/prisma.service';
import type { Access } from '../access/access';
import type { PrismaService } from '../db/prisma.service';
import type { AttendanceService } from '../workforce/attendance.service';
import { MobilePosController } from './mobile.controller';
import { mask, mobilePeriod, mobileReport } from './mobile-report';

const site = { id: 's', name: 'Deneme', businessName: 'Deneme', businessId: 'i', archived: false, shift: 180, tz: 'Europe/Istanbul', currency: 'TRY' };
const now = new Date('2026-03-02T23:30:00Z');
const period = mobilePeriod(site, { period: 'today' }, now);

describe('E11 · mobil yönetici', () => {
  it.each([
    ['today', '2026-03-02', '2026-03-03'], ['yesterday', '2026-03-01', '2026-03-02'],
    ['week', '2026-03-02', '2026-03-03'], ['month', '2026-03-01', '2026-03-03'],
  ])('F·M-02/07–11 · şube kesim saatiyle %s', (key, start, end) => {
    const p = mobilePeriod(site, { period: key }, now);
    expect(p.from.toISOString()).toBe(start + 'T00:00:00.000Z');
    expect(p.to.toISOString()).toBe(end + 'T00:00:00.000Z');
  });

  it('F·M-02/09,12,32,46 · saat dahil 45 gün, bozuk ve ters aralık ile yaz saati boşluğu', () => {
    const custom = (from: string, to: string) => mobilePeriod({ ...site, tz: 'Europe/Berlin' }, { period: 'custom', from, to }, now);
    const start = '2026-10-01T10:15';
    expect(custom(start, '2026-11-15T10:15').to.toISOString()).toBe('2026-11-15T09:15:00.000Z');
    for (const end of ['2026-11-15T10:16', '2026-10-31T24:00', '2026-10-01T10:14', '2026-11-31T06:00', start, '']) {
      expect(() => custom(start, end)).toThrow();
    }
    expect(() => custom('2026-03-29T02:15', '2026-03-29T04:00')).toThrow();
  });

  it('F·M-01/36–37 · yalnız aynı hesapta hem onay hem ilgili rapor yetkisi olan şubeler', async () => {
    const tills = [{ id: 'ana', branchId: 'a', name: null as string | null }];
    const tx = {
      branch: { findMany: async () => ['a', 'b', 'c'].map(id => ({ id, business: { name: 'Deneme', currency: 'TRY' } })) },
      posDrawerSession: { findMany: jest.fn(async () => [{ branchId: 'a', drawerId: 'ana', openedAt: now }]) },
      posDrawer: { findMany: jest.fn(async () => tills) },
      posDelivery: { groupBy: jest.fn(async () => [{ branchId: 'b', _count: 3 }]) },
      $queryRaw: async () => [],
    };
    const access = {
      accountId: 'hesap', moduleEnabled: () => true,
      coversBranch: (key: string, b: { id: string }) => key === 'POS_APPROVE' ? b.id !== 'c' : key === 'SALES_VIEW' ? b.id !== 'a' : b.id !== 'b',
    } as unknown as Access;
    const db = { run: jest.fn((_access, fn) => fn(tx)) } as unknown as PrismaService;
    const controller = new MobilePosController(db, {} as AttendanceService);
    expect(await controller.notices(access)).toEqual({ sessions: [{ branchId: 'a', openedAt: now }], orders: [{ branchId: 'b', count: 3 }] });
    expect(db.run).toHaveBeenCalledWith(access, expect.any(Function));
    expect(tx.posDrawerSession.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { accountId: 'hesap', branchId: { in: ['a'] }, closedAt: null } }));
    expect(tx.posDrawer.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { accountId: 'hesap', archivedAt: null, branchId: { in: ['a'] } } }));
    // İkinci kasa eklenince açık kasanın adı da yazılır.
    tills.push({ id: 'bar', branchId: 'a', name: 'Bar' });
    expect((await controller.notices(access)).sessions).toEqual([{ branchId: 'a', openedAt: now, drawerName: 'Ana kasa' }]);
    expect(tx.posDelivery.groupBy).toHaveBeenCalledWith(expect.objectContaining({ where: { accountId: 'hesap', branchId: { in: ['b'] }, status: 'PENDING' } }));
  });

  it('F·M-02/13–51 · kuruş, kayıp, ödeme ve satış istatistiği hesap ve şube sınırında kalır', async () => {
    const scope = { accountId: 'a', branchId: 's' };
    const ref = { ticketId: 't', ticket: { number: 5 } };
    const channels = ['GETIR', 'YEMEKSEPETI', 'TRENDYOL', 'MIGROS', 'POS'];
    const many = (rows: object[]) => ({ findMany: jest.fn(async (_query: { where: Record<string, unknown> }) => rows) });
    const db = {
      posTicket: many([]),
      posTable: many([{ id: 'm', name: 'Masa' }]),
      posTicketEvent: many(['VOID_LINE', 'CANCEL_TICKET', 'TREAT', 'WASTE_LINE', 'DISCOUNT'].map(type => ({
        ...ref, type, actorName: 'Yetkili', createdAt: now, amount: 150, payload: { reason: 'Deneme', note: 'Açıklama', name: 'Ürün', quantity: 2 },
      }))),
      posDelivery: many([{ ...ref, channel: 'GETIR', note: 'Kapıda', status: 'READY' }]),
      posTicketPayment: many([{ ...ref, name: 'Kart', amount: 120, cardLast4: '0123', status: 'SUCCESS' },
        { ...ref, name: 'Kart', amount: 110, status: 'FAILED' }, { ...ref, kind: 'STAFF_POINTS', name: 'Puan', amount: 10, status: 'SUCCESS', staffName: 'Ekip' }]),
      sale: many([...channels.map((channel, i) => ({ id: channel, currency: 'TRY', type: 'SALE', externalId: String(i), total: 200, nonRevenueTotal: 10,
        items: [{ name: 'Ürün', total: 200, quantity: 2, discountTotal: 15 }] })),
        { id: 'r', currency: 'TRY', type: 'RETURN', externalId: '4:iade', total: 150, nonRevenueTotal: 0, items: [] }]),
      stockMovement: many([{ sourceId: 'POS', quantity: new Prisma.Decimal(-2), unitCost: new Prisma.Decimal(40) }]),
    };
    db.posTicket.findMany.mockResolvedValueOnce([{ id: 't', tableId: 'm', number: 5, total: 1000, paidTotal: 150 }])
      .mockResolvedValueOnce([{ id: 't', lines: [{ name: 'Ürün', total: 100, quantity: 1 }, { name: 'İkinci', total: 50, quantity: 2 }] }])
      .mockResolvedValueOnce(channels.map((channel, i) => ({ id: String(i), deliveries: [{ channel }],
        promoNotes: [{ applied: true, amount: 20, name: 'Öğle' }] })));
    const report = await mobileReport(db as unknown as Tx, 'a', { id: 's', currency: 'TRY' }, period, true);
    expect(report.revenue).toBe(800);
    expect(report.open[0]).toMatchObject({ ticketId: 't', name: 'Masa', unpaid: 850 });
    expect(report.losses.map(l => l.kind)).toEqual(['İptal', 'İptal', 'İkram', 'Zayi', 'İndirim']);
    for (const l of report.losses) expect(l).toMatchObject({ number: 5, staff: 'Yetkili', reason: 'Deneme', note: 'Açıklama' });
    expect(report.orders[0]).toMatchObject({ ticketId: 't', channel: 'Getir', note: 'Kapıda', status: 'READY' });
    expect(report.payments[0].card).toBe('•••• 0123');
    expect(report.payments[2].staffName).toBe('Ekip');
    expect(mask('12345678')).toBeNull();
    expect(report.perReceipt).toBe(2);
    expect(report.cost?.amount).toBe(80);
    expect(report.breakdowns['Ödeme tipleri'][0]).toEqual({ name: 'Kart', quantity: 1, total: 120, percent: 92.3, currency: 'TRY' });
    expect(report.breakdowns['Kanallar'].map(g => g.name)).toEqual(['Getir', 'Yemeksepeti', 'Trendyol Yemek', 'Migros Yemek', 'POS']);
    expect(report.breakdowns['Kanallar'][4].total).toBe(40);
    expect(report.breakdowns['İptal edilenler'][1]).toMatchObject({ name: 'İkinci', total: 50, quantity: 2 });
    expect(report.lossTotals.find(l => l.name === 'İptal')?.total).toBe(300);
    for (const [label, amount] of Object.entries({ Ürünler: 1000, 'İndirimli ürünler': 75, 'İptal edilenler': 250, 'İndirim sebepleri': 150, Kampanyalar: 100 })) {
      expect(report.breakdowns[label as keyof typeof report.breakdowns][0].total).toBe(amount);
    }
    for (const table of Object.values(db)) {
      for (const [{ where }] of table.findMany.mock.calls) {
        expect(where).toMatchObject({ accountId: 'a' });
        expect(where.ticket ?? where).toMatchObject(scope);
      }
    }
    expect(db.posTicketEvent.findMany.mock.calls[0][0].where).toMatchObject({ createdAt: { gte: period.from, lt: period.to }, amount: { not: null } });
    expect((await mobileReport(db as unknown as Tx, 'a', { id: 's', currency: 'TRY' }, period, false)).cost).toBeNull();
    expect(db.stockMovement.findMany).toHaveBeenCalledTimes(1);
  });
});

it('fiş başına ürün adedi ayrı kalem yazılan seçeneği saymaz', async () => {
  const none = { findMany: async () => [] };
  const items = [{ name: 'Latte', productKey: 'latte', note: null, total: 300, quantity: 3, discountTotal: 0 },
    { name: 'Yulaf', productKey: 'sec:yulaf', note: 'Latte seçeneği', total: 30, quantity: 3, discountTotal: 0 }];
  const tx = { posTicket: none, posTable: none, posTicketEvent: none, posDelivery: none, posTicketPayment: none,
    sale: { findMany: async () => [{ id: 's', currency: 'TRY', type: 'SALE', externalId: 'f', total: 330, nonRevenueTotal: 0, items }] },
    $queryRaw: async () => [{ ticketId: 'f', productKey: 'sec:yulaf', quantity: 3, parentName: 'Latte' }] };
  const report = await mobileReport(tx as unknown as Tx, 'a', { id: 's', currency: 'TRY' }, period, false);
  expect(report).toMatchObject({ revenue: 330, perReceipt: 3 });
  expect(report.breakdowns['Ürünler'].map(g => g.total)).toEqual([300, 30]);
});

describe('Mobil günlük satış özeti', () => {
  beforeEach(() => { jest.useFakeTimers().setSystemTime(now); });
  afterEach(() => { jest.useRealTimers(); });

  function setup() {
    const aggregate = jest.fn().mockResolvedValue([]);
    const policy = jest.fn().mockResolvedValue([]);
    const tx = {
      account: { findUnique: async () => null },
      $queryRaw: policy,
      branch: { findUnique: async () => ({ ...site, timezone: site.tz, dayCutoffHour: 3, business: { name: 'İşletme', currency: 'TRY' } }) },
      sale: { groupBy: aggregate },
    };
    const db = { run: (_: unknown, fn: Function) => fn(tx) } as unknown as PrismaService;
    const controller = new MobilePosController(db, {} as AttendanceService);
    const access = { accountId: 'a', moduleEnabled: () => true,
      coversBranch: (key: string, branch: typeof site) => key === 'SALES_VIEW' && branch.id === site.id,
    } as unknown as Access;
    return { aggregate, policy, controller, access };
  }

  it('şubenin gece kesimiyle net satış ve fiş sayısı verir, ayrıntı içermez', async () => {
    const { aggregate, controller, access } = setup();
    aggregate.mockResolvedValueOnce([
      { type: 'SALE', currency: 'TRY', _count: 3, _sum: { total: 84000, nonRevenueTotal: 1500 } },
      { type: 'RETURN', currency: 'TRY', _count: 1, _sum: { total: 23000, nonRevenueTotal: 500 } },
    ]);
    expect(await controller.summary(access, site.id)).toEqual({
      accountId: 'a', businessId: 'i', branchId: 's', localFrom: '2026-03-02T03:00', localTo: '2026-03-03T03:00',
      currency: 'TRY', currencies: ['TRY'], revenue: 60000, receipts: 3,
    });
    expect(aggregate).toHaveBeenCalledWith({
      by: ['type', 'currency'], _count: true, _sum: { total: true, nonRevenueTotal: true },
      where: { accountId: 'a', businessId: 'i', branchId: 's', source: { accountId: 'a', kind: 'POS' },
        status: 'COMPLETED', soldAt: { gte: period.from, lt: period.to } },
    });
    await expect(controller.summary(access, site.id)).resolves.toMatchObject({ revenue: 0, receipts: 0 });
  });

  it('yalnız kasa raporu yetkisi veya kapalı POS ile satış toplamı okunmaz', async () => {
    const { aggregate, policy, controller, access } = setup();
    const restricted = { ...access, coversBranch: (key: string) => key === 'POS_REPORTS_VIEW' } as unknown as Access;
    await expect(controller.summary(restricted, site.id)).rejects.toMatchObject({ status: 403 });
    policy.mockResolvedValue([{ blocked: ['POS'] }]);
    await expect(controller.summary(access, site.id)).rejects.toMatchObject({ status: 403 });
    await expect(controller.sales(access, site.id, { period: 'today' })).rejects.toMatchObject({ status: 403 });
    expect(aggregate).not.toHaveBeenCalled();
  });
});
