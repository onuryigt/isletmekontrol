import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import type { Tx } from '../../db/prisma.service';
import type { StaffCtx } from '../pos-auth.service';
import * as bridge from './bridge';
import { board, deliveryPrintPolicy, deliveryChannelCsv, deliveryReportRange, inbox } from './reports';

describe('delivery channel reporting range/export', () => {
  it('defaults to branch-local day and returns an end-exclusive timezone range', () => {
    const range = deliveryReportRange(undefined, undefined, 'Europe/Istanbul', new Date('2027-01-10T22:30:00.000Z'));
    expect(range.from).toBe('2027-01-11');
    expect(range.to).toBe('2027-01-11');
    expect(range.fromAt.toISOString()).toBe('2027-01-10T21:00:00.000Z');
    expect(range.until.toISOString()).toBe('2027-01-11T21:00:00.000Z');
  });
  it('uses next local midnight across daylight-saving changes', () => {
    const range = deliveryReportRange('2024-03-10', '2024-03-10', 'America/New_York');
    expect(range.fromAt.toISOString()).toBe('2024-03-10T05:00:00.000Z');
    expect(range.until.toISOString()).toBe('2024-03-11T04:00:00.000Z');
  });
  it('rejects malformed, reversed, and overlong date ranges', () => {
    expect(() => deliveryReportRange('2027-02-30', '2027-03-01', 'UTC')).toThrow(BadRequestException);
    expect(() => deliveryReportRange('2027-03-02', '2027-03-01', 'UTC')).toThrow(BadRequestException);
    expect(() => deliveryReportRange('2025-01-01', '2027-01-02', 'UTC')).toThrow(BadRequestException);
  });
  it('uses all orders in the selected branch days for share, even with an empty live board', async () => {
    const createdAt = new Date('2027-01-01T10:00:00Z');
    const delivered = {
      channel: 'GETIR', status: 'DELIVERED', paymentChannel: 'ONLINE', createdAt,
      ticket: { total: 12000, taxTotal: 1000 }, cost: 2000, commissionBp: 500,
    };
    const report = [delivered, { ...delivered, status: 'CANCELLED' }, { ...delivered, channel: 'MIGROS' }];
    const findMany = jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce(report);
    const empty = { findMany: async () => [] };
    const tx = {
      posDelivery: { findMany }, posDeliverySettings: { findFirst: async () => null },
      posAddress: empty, posCustomer: empty, posTicketLine: empty, posCourierShift: empty, membership: empty,
      posDeliveryZone: { count: async () => 0 }, posChannelCommission: { count: async () => 0 },
    } as unknown as Tx;
    const scope = { accountId: 'account', businessId: 'business', branchId: 'branch', timezone: 'Europe/Istanbul' };
    const result = await board(tx, scope, null!, 'PENDING', 0, undefined, false, '2027-01-01', '2027-01-03');
    expect(findMany.mock.calls[1][0].where).toEqual({
      branchId: scope.branchId,
      createdAt: { gte: new Date('2026-12-31T21:00:00Z'), lt: new Date('2027-01-03T21:00:00Z') },
    });
    expect(result).toMatchObject({
      reportRange: { from: '2027-01-01', to: '2027-01-03' },
      channels: [
        { channel: 'GETIR', count: 2, shareBp: 6667, gross: 12000, commission: 600, net: 11400, profit: 8400 },
        { channel: 'MIGROS', count: 1, shareBp: 3333 },
      ],
    });
  });
  it('exports channel aggregates as formula-safe UTF-8 CSV', () => {
    const file = deliveryChannelCsv([{
      channel: '=HYPERLINK("x")', count: 1, shareBp: 10000, gross: 12000, commission: 0, net: 12000,
      profit: null, acceptSeconds: null, rejected: 0, cancelled: 0, cancelBp: 0,
    }], '2027-01-01', '2027-01-01');
    expect(file.filename).toBe('teslimat_kanal_2027-01-01_2027-01-01.csv');
    expect(file.body).toContain('\uFEFFKanal;Sipariş');
    expect(file.body).toContain('İade öncesi brüt ciro');
    expect(file.body).toContain('Tahmini komisyon');
    expect(file.body).toContain('Tahmini net ciro');
    expect(file.body).toContain('platform ödemesini doğrulamaz');
    expect(file.body).toContain('Tahmini kâr');
    expect(file.body).toContain("'=HYPERLINK(\"\"x\"\"")
  });
});

describe('Pazaryeri gelen kutusu', () => {
  const ctx = { accountId: 'account', branchId: 'branch', businessId: 'business', terminalId: 'terminal' } as StaffCtx;
  const connection = { enabled: true, platform: 'GETIR', driver: 'bridge', secret: 'never-return', remoteBranch: 'private-store' };
  afterEach(() => { jest.restoreAllMocks(); });

  function setup(watch: boolean, live: boolean, platforms: object, pending = 0, cancelled = 0) {
    jest.spyOn(bridge, 'bridgeMode').mockReturnValue(live);
    const query = jest.fn().mockResolvedValue([{ pending, cancelled }]);
    const empty = { findMany: async () => [] };
    const tx = {
      $queryRaw: query,
      posTerminal: { ...empty, findUniqueOrThrow: async () => ({
        branch: { businessId: ctx.businessId }, profile: { role: 'CASHIER' },
        settings: { marketplaceWatch: watch, orderBell: false },
      }) },
      posSettings: { findUnique: async () => null },
      posDeliverySettings: { findFirst: async () => ({ settings: { branch: {}, platforms } }) },
      posServiceCall: empty, posQrRequest: empty, posMenuItem: empty, posTable: empty,
    } as unknown as Tx;
    return { tx, query };
  }

  it.each([[false, true], [true, false]])('izleme %s ve köprü %s iken gereksiz sorgu yapmaz', async (watch, live) => {
    const { tx, query } = setup(watch, live, { GETIR: connection }, 1, 2);
    expect(await inbox(tx, ctx)).not.toHaveProperty('marketplace');
    expect(query).not.toHaveBeenCalled();
  });

  it('yalnızca etkin ve uyumlu kanal adlarıyla şube sayaçlarını döndürür', async () => {
    const { tx, query } = setup(true, true, {
      GETIR: connection,
      TRENDYOL: { ...connection, platform: 'TRENDYOL', enabled: false },
      MIGROS: { ...connection, platform: 'MIGROS', driver: undefined },
      MOBILE: { ...connection, platform: 'MOBILE' },
    }, 3, 2);
    const result = await inbox(tx, ctx);
    expect(result.marketplace).toEqual({ channels: ['GETIR'], pending: 3, cancelled: 2 });
    expect(JSON.stringify(result)).not.toMatch(/never-return|private-store/);
    expect(query).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith(expect.any(Array), ctx.accountId, ctx.branchId, bridge.marketplaces);
  });

  it('tüm kanallar kapansa da çözümlenmemiş iptal görünür', async () => {
    const { tx } = setup(true, true, { GETIR: { ...connection, enabled: false } }, 0, 1);
    expect((await inbox(tx, ctx)).marketplace).toEqual({ channels: [], pending: 0, cancelled: 1 });
  });

  it('açık kanal veya bekleyen işlem yoksa sayaç alanını eklemez', async () => {
    const { tx } = setup(true, true, {});
    expect(await inbox(tx, ctx)).not.toHaveProperty('marketplace');
  });

  it('yeni sipariş olmasa da izlenecek kanalları bildirir', async () => {
    const { tx } = setup(true, true, { GETIR: connection });
    expect((await inbox(tx, ctx)).marketplace).toEqual({ channels: ['GETIR'], pending: 0, cancelled: 0 });
  });
});

describe('delivery print switches and routing', () => {
  it('keeps cancellation rules distinct from acceptance and checks the selected channel', () => {
    expect(deliveryPrintPolicy(null)).toEqual({ delivery: 'ON', takeaway: 'ON', cancelDelivery: 'ON', cancelTakeaway: 'ON' });
    expect(deliveryPrintPolicy({
      settings: { printOnDeliveryConfirm: false },
      rules: [{ event: 'VOID', channels: ['TAKEAWAY'], target: 'STATIONS' }],
    })).toEqual({ delivery: 'OFF', takeaway: 'NO_RULE', cancelDelivery: 'NO_RULE', cancelTakeaway: 'ON' });
  });
});
