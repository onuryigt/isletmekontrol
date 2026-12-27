import type { Prisma } from '@prisma/client';
import { DEFAULT_PAYMENT_LINES } from '../../finance/finance';
import { saveClosing } from './finance';
import { mismatches, receiptTotal, report } from './report';
import { declaration, expected } from './rules';

const now = new Date('2026-04-05T09:00:00Z');
const day = '2026-04-05';
const many = (rows: unknown[] = []) => ({ findMany: async () => rows });
const none = { findUnique: async () => null, count: async () => 0 };

/** Rapor kalem, ödeme ve teslimatı ayrı birleşimlerle okur; sahte veritabanı sorguyu tablosundan tanır. */
const sql = (tables: { items?: unknown[]; tenders?: unknown[]; deliveries?: unknown[]; payments?: unknown[]; refunds?: unknown[] }) => async (query: Prisma.Sql) => {
  const table = [['JOIN sale_items', 'items'], ['JOIN sale_payments', 'tenders'], ['FROM pos_refunds', 'refunds'], ['JOIN pos_ticket_payments', 'payments'], ['JOIN pos_deliveries', 'deliveries']]
    .find(([text]) => query.text.includes(text))![1];
  return tables[table as keyof typeof tables] ?? [];
};

describe('X ve Z dökümü', () => {
  it('kuver, zayi, ikram maliyeti, kupon, tartılı ürün ve paket aynı satıştan okunur', async () => {
    const sale = { id: 's', type: 'SALE' as const, currency: 'TRY', staffName: 'Görevli', tableName: 'Masa', openedAt: new Date(+now - 5400000), closedAt: now, source: { kind: 'POS' }, externalId: 'a', soldAt: now, guestCount: 3,
      total: 1600, serviceCharge: 600, nonRevenueTotal: 0, treatTotal: 100, discountTotal: 300 };
    const waste = { type: 'WASTE_LINE', actorName: 'Görevli', amount: 350, payload: { name: 'Ürün', quantity: 2, reason: 'Döküldü' } };
    const tx = {
      posTicket: { findMany: async ({ where }: { where: { closedAt?: unknown } }) => where.closedAt ?
        [{ id: 'a', serviceChargeType: 'PER_GUEST', serviceChargeValue: 200,
          promoNotes: [{ applied: true, name: 'Deneme', mode: 'COUPON', amount: 300 }] }] : [] },
      business: { findUniqueOrThrow: async () => ({ currency: 'TRY' }) }, sale: many([sale]), posTicketPayment: { ...many(), groupBy: async () => [], ...none },
      posRefund: none, $queryRaw: sql({ items: [{ saleId: 's', productKey: 'p', total: 1000, quantity: 0.125 }], tenders: [{ saleId: 's', method: 'CASH' }],
        deliveries: [{ ticketId: 'a', channel: 'MOBILE' }] }), posAccountEntry: many(), posMenuItem: many([{ productKey: 'p' }]),
      posTicketEvent: many([waste,waste,{ type: 'TREAT', amount: 100, payload: { cost: 65 } }]),
      posOpsPolicy: none, posSettings: none, posApprovalRequest: none, posCourierShift: none,
    };
    const { stats } = await report(tx as never, { from: now, to: now, day, site: { tz: 'Europe/Istanbul' } } as never, now);
    expect(stats.covers[0]).toMatchObject({ name: '200', quantity: 3, total: 600 });
    expect(receiptTotal([sale, { type: 'RETURN', total: 100 }])).toBe(1500);
    expect(stats.revenue).toBe(1000 + 3 * 200);
    expect(stats.seating).toEqual([{ name: 'Masa', minutes: 90 }]);
    expect(stats.staffDetail[0]).toMatchObject({ receipts: 1, average: 1600, perReceipt: 0.13, waste: 700, discount: 300, treat: 100 });
    expect(stats.coverHours[0]).toMatchObject({ name: '12:00', average: 533, quantity: 3 });
    expect(stats.kg).toBe(0.125);
    expect(stats.platforms[0]).toMatchObject({ name: 'Mobil uygulama', total: 1600 });
    expect(stats.waste[0]).toMatchObject({ name: 'Ürün · Döküldü', quantity: 4, total: 700 });
    expect(stats.operations.find(o => o.type === 'TREAT')?.cost).toBe(65);
    expect(stats.operations.find(o => o.reason === 'Kupon')?.total).toBe(300);
  });

  it('aynı adlı satıcılar, zayi işlemini yapan ve tahsilatı alan üyeler tek raporda ayrı kalır', async () => {
    const sale = { type: 'SALE', currency: 'TRY', staffName: 'Ece', source: { kind: 'POS' }, soldAt: now, externalId: 'b',
      total: 100, nonRevenueTotal: 0, treatTotal: 0, discountTotal: 0 };
    const payment = { number: 1, courierShift: false, name: 'Kart', takenByName: 'Ece', amount: 100, createdAt: now };
    const tx = {
      posTicket: many(), business: { findUniqueOrThrow: async () => ({ currency: 'TRY' }) }, sale: many([
        { ...sale, staffMembershipId: 'private-b', total: 200 },
        { ...sale, staffMembershipId: 'private-a', staffName: 'Eski', soldAt: new Date(+now - 60000) },
        { ...sale, staffMembershipId: 'private-a' },
      ]),
      posTicketPayment: { ...none, groupBy: async () => [] },
      posTicketEvent: many([
        { type: 'WASTE_LINE', actorName: 'Ece', membershipId: 'private-b', amount: 70, createdAt: now },
        { type: 'DISCOUNT', actorName: 'Ece · 1', membershipId: 'private-c', amount: 50, createdAt: now },
        { type: 'WASTE_LINE', actorName: 'Ece', membershipId: null, amount: 30, createdAt: now },
      ]),
      $queryRaw: sql({ payments: [
        { ...payment, takenByMembershipId: 'private-a' }, { ...payment, takenByMembershipId: 'private-b' },
        { ...payment, takenByMembershipId: 'private-a', takenByName: 'Eski', createdAt: new Date(+now - 60000) },
      ] }), posRefund: none, posAccountEntry: many(), posMenuItem: many(),
      posOpsPolicy: none, posSettings: none, posApprovalRequest: none, posCourierShift: none,
    };
    const { stats } = await report(tx as never, { from: now, to: now, day, site: { tz: 'Europe/Istanbul' } } as never, now);
    const [a,b,old] = stats.payments;
    expect(stats.duplicateStaffNames).toBe(true);
    expect(a.cashierIndex).toBe(old.cashierIndex);
    expect(a.cashierIndex).not.toBe(b.cashierIndex);
    expect(old.takenByName).toBe(a.takenByName);
    expect(new Set([a.takenByName, b.takenByName, 'Ece · 1', stats.operations[2].staff]).size).toBe(4);
    expect(stats.staff).toEqual([
      { name: b.takenByName, quantity: 1, total: 200, percent: 50 },
      { name: a.takenByName, quantity: 2, total: 200, percent: 50 },
    ]);
    expect(stats.operations[0].staff).toBe(b.takenByName);
    expect(stats.staffDetail.map(r => [r.name, r.waste])).toEqual([[b.takenByName, 70], [a.takenByName, 0], [stats.operations[2].staff, 30]]);
    expect(JSON.stringify(stats)).not.toContain('private-');
  });

  it('iade ödemesini satışın kasa aralığında sayar, eski kayıtları ve kullanıcı filtrelerini korur', async () => {
    const from = new Date('2026-04-05T03:00:00Z');
    const to = new Date('2026-04-06T03:00:00Z');
    const refunds = [{ kind: 'CARD', amount: 500, status: 'SUCCESS' }, { kind: 'CASH', amount: 100, status: 'SUCCESS' }];
    const query = jest.fn(sql({ refunds: refunds.map(payment => ({ payments: [payment] })) }));
    const tx = {
      posTicket: many(), business: { findUniqueOrThrow: async () => ({ currency: 'TRY' }) }, sale: many(), posTicketPayment: { ...many(), ...none, groupBy: async () => [] },
      $queryRaw: query, posRefund: none, posAccountEntry: many(), posMenuItem: many(), posTicketEvent: many(),
      posOpsPolicy: none, posSettings: none, posApprovalRequest: none, posCourierShift: none,
    };
    const { stats } = await report(tx as never, { from, to, day, site: { id: 'şube', tz: 'Europe/Istanbul' } } as never, now,
      { terminalId: 'kasa', memberId: 'personel' });
    const text = (part: string) => query.mock.calls.map(([q]) => q).find(q => q.text.includes(part))!;
    const paid = text('JOIN pos_ticket_payments');
    expect(paid.text).toMatch(/COALESCE\(y.settled_at, y.created_at\) >= \$5 AND COALESCE\(y.settled_at, y.created_at\) < \$6/);
    expect(paid.values).toEqual(['şube', 'SUCCESS', 'PENDING_DEVICE_VOID', 'RETURNED', from, to, 'kasa', 'personel']);
    const refund = text('FROM pos_refunds');
    expect(refund.text).toMatch(/LEFT JOIN sales s ON s.id = r.sale_id/);
    expect(refund.text).toMatch(/COALESCE\(s.sold_at, r.created_at\) >= \$3\s+AND COALESCE\(s.sold_at, r.created_at\) < \$4/);
    expect(refund.text).toMatch(/r.terminal_id = \$5::uuid\s+AND r.by_membership_id = \$6::uuid/);
    expect(refund.values).toEqual(['OPEN_RETURN', 'şube', from, to, 'kasa', 'personel']);
    expect(stats.refunds).toEqual(refunds);
  });

  it('kalem ve ödeme hatalarını farklı hesaplar, servis ücretini hata saymaz', async () => {
    const sale = { status: 'COMPLETED', total: 600, serviceCharge: 100, discountTotal: 0,
      source: { kind: 'POS' }, items: [{ total: 500 }], payments: [{ amount: 600 }] };
    const rows = await mismatches({ posCashMovement: many() } as never, 'b', [sale,
      { ...sale, payments: [{ amount: 650 }] }, { ...sale, items: [{ total: 300 }] }] as never);
    expect(rows.map(r => [r.types,r.diff])).toEqual([[['PAYMENTS'],50],[['ITEMS'],-200]]);
  });

  it('devir, tahsilat ve bahşiş Z cirosunu büyütmez, iadeyi bir defa düşer', async () => {
    const tx = {
      cashClosing: { findFirst: async () => null, create: jest.fn(async () => ({ id: 'd' })) },
      salesSource: { findFirst: async () => ({ id: 's' }) }, posDayClose: { create: jest.fn(async () => ({ id: 'k' })) },
      closingPaymentLine: { count: async () => 3, ...many(DEFAULT_PAYMENT_LINES.map(l => ({ ...l, id: l.kind, labelMatch: [] }))) },
      cashClosingLine: { createMany: jest.fn() }, posDrawerSession: { update: jest.fn() }, posDrawerDay: { create: jest.fn() },
    };
    const payments = [{ kind: 'CASH', amount: 800, tip: 0 },{ kind: 'CARD', amount: 600, tip: 50 },
      { kind: 'MOBILE', amount: 500, tip: 10 }].map(p => ({ ...p, change: 0, name: p.kind, bankName: null, source: 'MANUAL', tendered: null }));
    const refunds = [{ kind: 'CARD', amount: 100, status: 'SUCCESS' }];
    const collections = [{ method: 'CASH', amount: 300 },{ method: 'CARD', amount: 200 }];
    const system = expected(1000,[{ kind: 'DROP', amount: 400 }],80,payments,refunds,collections);
    const count = declaration({ sessionId: 'a', cash: 1560, banks: [{ name: 'Bir',amount: 750 }], mobile: 510, carryOver: 0 },system);
    const carried = { total: 100, open: 100, earlier: 0, tickets: [{ ticketId: 'a', number: 1, open: 100, earlier: 0 }], payments: [] };
    await saveClosing(tx as never, {} as never, { businessDate: new Date(day), sessions: [{ id: 'a' }], stats: { receiptTotal: 1800, receipts: 3 }, earlier: { part: 1, days: [], from: null, total: 0, receipts: 0, cash: 0, card: 0, plans: [] }, money: { payments, refunds, collections },
      totals: { opening: 1000, carryOver: 0, system, count, noTillMobile: 0 }, closes: true, coversUntil: null, uncounted: { payments: [], refunds: [], collections: [] }, carried, detail: {},
      fiscalZ: { from: now.toISOString(), to: new Date(+now + 86400000).toISOString(), status: 'PENDING', expected: 1800, devices: [] } } as never,now);
    expect(tx.posDayClose.create).toHaveBeenCalledWith({ data: expect.objectContaining({ cashTotal: 800,cardTotal: 500,total: 1800 }) });
    expect(tx.cashClosing.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      systemSnapshot: expect.objectContaining({ cashAdjustment: -160, byLine: { CASH: 800, CARD: 500, ONLINE: 500 }, totalDiff: 0, total: 1800, carriedCollections: carried }),
    }) });
    expect(tx.cashClosingLine.createMany).toHaveBeenCalledWith({ data: expect.arrayContaining([
      expect.objectContaining({ kind: 'CARD',declaredAmount: 500 }),expect.objectContaining({ kind: 'ONLINE',declaredAmount: 500 }),
    ]) });
  });
});
