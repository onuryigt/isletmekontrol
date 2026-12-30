import { SalesReportsService } from '../sales/sales-reports.service';
import { runOp } from './ticket-ops';
import { ticketView } from './tickets.service';
import { PosReceiptsService, receiptRow } from './receipts.service';
import { PosCustomerDisplayService } from './printing/customer-display.service';
import type { StaffCtx } from './pos-auth.service';

const ctx = { accountId: 'hesap', branchId: 'şube', access: { coversBranch: () => true } } as unknown as StaffCtx;
const tarih = new Date('2026-01-01T12:00:00Z');
const odeme = (change: number) => ({ status: 'SUCCESS', kind: 'CASH', amount: 2500, change, tip: 0, refundedAmount: 0 });
const fis = {
  id: 'fiş', status: 'PAID', total: 5000, changeGiven: 2500, branchId: 'şube', refundedTotal: 5000,
  lines: [{ id: 'ürün', name: 'Ürün', quantity: 1, total: 5000, unitPrice: 5000, taxRateBp: 1000 }],
  payments: [odeme(2500), odeme(0)], refunds: [], events: [],
};
const silinen = [
  { id: 'çay', name: 'Çay', removedAt: tarih, removeKind: 'WASTE', quantity: 1, total: 4000 },
  { id: 'eski', name: 'Limon', removedAt: new Date('2026-01-01T11:59:00Z'), parentLineId: 'çay', quantity: 1, total: 500 },
  { id: 'bal', name: 'Bal', removedAt: tarih, parentLineId: 'çay', quantity: 1, total: 1000 },
];
const detay = () => new PosReceiptsService({
  run: async (scope: unknown, fn: (tx: unknown) => unknown) => {
    expect(scope).toEqual({ accountId: 'hesap' });
    return fn({
      posTicket: { findFirst: ({ where }: { where: unknown }) => {
        expect(where).toMatchObject({ accountId: 'hesap', branchId: 'şube', id: 'fiş' });
        return { ...fis, lines: silinen };
      } },
      posTicketEvent: { findMany: () => [{ type: 'MERGE_IN', payload: { from: { number: 12 } } }] },
    });
  },
} as never).detail(ctx, 'fiş');

it('müşteri ekranında toplam para üstü yerine son tahsilatın para üstü bulunur', async () => {
  const ekran = new PosCustomerDisplayService(null as never, null as never);
  const tx = { posTicket: { findUnique: () => ({ ...fis, paidTotal: 0, payments: [...fis.payments, { ...odeme(1000), status: 'FAILED' }] }) } };
  expect(await ekran['cart'](tx as never, 'fiş', 'şube')).toMatchObject({ changeDue: 0, paidTotal: 5000, remaining: 0 });
  expect(await ekran['cart'](tx as never, 'fiş', 'diğer')).toBeNull();
});

it('ödenen ve kalan aynı ödeme satırlarından gelir, iade sonrasında geçmiş neti sıfırdır', () => {
  const v = ticketView({ ...fis, paidTotal: 0 } as never);
  expect(v).toMatchObject({ paidTotal: 5000, remaining: 0, changeGiven: 2500 });
  expect(receiptRow(v)).toMatchObject({ paymentTotal: 5000, paymentDiff: 0, refundedTotal: 5000, netTotal: 0 });
});

it('zayi ve iptal geçmişi seçenek farkını hem açık adisyonda hem ayrıntıda gösterir', async () => {
  const d = await detay();
  expect(d.removedLines).toMatchObject([{ total: 5000, name: 'Çay (Bal)' }]);
  expect(d.ticket.removed).toMatchObject([{ total: 5000, name: 'Çay (Bal)' }]);
});

it('birleştirilen adisyon numarası günlükte Türkçe görünür', async () => {
  expect((await detay()).events[0].label).toBe('Birleştirme · #12');
});

it('aynı kullanıcının panelden kaldırdığı açık kalem geri alınabilir iptaldir', async () => {
  const lines = [{ ...fis.lines[0], addedByMembershipId: 'üye', createdAt: tarih, paidQuantity: 0 }];
  const tx = { posReason: { findMany: () => [] }, posTicketLine: { updateMany: jest.fn() }, posRemotePolicy: { findUnique: () => null }, posPackageGrant: { findMany: () => [] } };
  const op = await runOp({ tx, ctx: { ...ctx, membershipId: 'üye', terminalId: null }, t: { lockSince: tarih },
    top: lines, live: lines, settings: {}, event: {}, now: tarih,
    dto: { type: 'VOID_LINE', lineId: 'ürün', reason: 'Yanlış giriş' } } as never);
  expect(op.kind).toBe('VOID');
});

it.each(['asc', 'desc'] as const)('fiş numaraları sayfalamadan önce sayısal sıralanır (%s)', async dir => {
  const numbers = ['1', '10', '2', '22', '8', '8-İ1', null];
  const rows = numbers.map(number => ({ id: number ?? 'eksik', externalId: '0', receiptNo: number, payments: [], soldAt: tarih, currency: 'TRY' }));
  const sale = {
    groupBy: ({ by, where }: { by: string[]; where: { branchId: unknown } }) => {
      expect(by).toEqual(['currency']);
      expect(where.branchId).toEqual({ in: ['şube'] });
      return [{ currency: 'TRY' }];
    },
    aggregate: () => ({ _sum: {}, _count: { _all: numbers.length } }),
    findMany: ({ where, take, skip }: { where: { branchId: unknown; id?: { in: string[] } }; take?: number; skip?: number }) => {
      expect(where.branchId).toEqual({ in: ['şube'] });
      const result = rows.filter(r => !where.id || where.id.in.includes(r.id));
      return result.slice(skip ?? 0, take ? (skip ?? 0) + take : undefined);
    },
  };
  const service = new SalesReportsService({ run: (scope: { accountId: string }, fn: (tx: unknown) => unknown) => {
    expect(scope.accountId).toBe('hesap');
    const saleItem = {
      groupBy: ({ where }: { where: { saleId: { in: string[] } } }) => {
        expect([...where.saleId.in].sort()).toEqual(['10', '2', '8', '8-İ1']);
        return [{ saleId: '8', _count: { _all: 3 } }];
      },
    };
    return fn({ sale, saleItem, saleAlertSettings: { findMany: () => [] } });
  } } as never);
  jest.spyOn(service, 'scope').mockResolvedValue({ period: {}, branches: [], branchIds: ['şube'] } as never);
  const r = await service.list({ accountId: 'hesap' } as never, { sort: 'receipt', dir, limit: 4, offset: 1 }, tarih);
  expect(r.total).toBe(numbers.length);
  expect(r).toMatchObject({ currency: 'TRY', currencies: ['TRY'] });
  expect(r.rows.map(row => row.itemCount)).toEqual(dir === 'asc' ? [0, 3, 0, 0] : [0, 0, 3, 0]);
  expect(r.rows.map(row => row.receiptNo)).toEqual(dir === 'asc' ? ['2', '8', '8-İ1', '10'] : ['10', '8-İ1', '8', '2']);
});
