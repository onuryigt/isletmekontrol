import { lineTotal, matchingWeight, MAX_ENTRY } from './money';
import { systemMethod } from './payment-methods.service';
import { TerminalAccessController } from './terminal-access.controller';
import { PosTerminalsService } from './terminals.service';
import { PosTicketsService } from './tickets.service';
import { sha256 } from './pos-auth.service';

describe('G1 · terminal ve tahsilat', () => {
  it('X-10/03,04 · ölçümü kaybetmeden gram ve kuruş hesabını korur', () => {
    expect(matchingWeight(0.35056, 0.351)).toBe(true);
    expect(matchingWeight(0.35056, 0.35)).toBe(false);
    expect(matchingWeight(0.350561, 0.351)).toBe(false);
    expect(matchingWeight(0.0005, 0.001)).toBe(true);
    expect(lineTotal(12000, 0.351)).toBe(4212);
    expect(MAX_ENTRY).toBe(2500);
  });

  it('C·P3-11/09 · cihazın kilidi devralınmaz, yabancı şube cihaz bilgisine erişemez', async () => {
    const findFirst = jest.fn().mockResolvedValue({ owner: 'Kasa cihazı' });
    const tx = {
      $queryRaw: jest.fn(), posFiscalTicket: { findFirst },
      posTicket: { findUnique: jest.fn().mockResolvedValue({ id: 'fiş', status: 'OPEN', branchId: 'şube', payments: [] }) },
    };
    const run = jest.fn((_ctx, fn) => fn(tx));
    const tickets = new PosTicketsService({ run } as never, {} as never, {} as never, {} as never);
    const ctx = { accountId: 'hesap', branchId: 'şube' };
    const access = { coversBranch: () => true };
    await expect(tickets.lock({ ...ctx, access, branchId: 'diğer' } as never, 'fiş')).rejects.toMatchObject({ status: 404 });
    expect(findFirst).not.toHaveBeenCalled();
    await expect(tickets.lock({ ...ctx, access } as never, 'fiş', true)).rejects.toMatchObject({
      status: 423, response: { code: 'TICKET_FISCAL_LOCKED', message: 'Kasa cihazı' },
    });
    expect(run.mock.calls[1][0]).toEqual({ accountId: 'hesap' });
    expect(findFirst.mock.calls[0][0].where).toEqual({ ...ctx, ticketId: 'fiş', state: 'BUSY' });
  });

  it('A·P-87/21,31,32 · aynı adı veya türü taşıyan özel yöntem sistem sayılmaz', () => {
    expect(systemMethod({ kind: 'UNPAID', name: 'Ödenmez' })).toBe(true);
    expect(systemMethod({ kind: 'UNPAID', name: 'Örnek yöntem' })).toBe(false);
    expect(systemMethod({ kind: 'CARD', name: 'Ödenmez' })).toBe(false);
  });

  it('X-03/11–13 · yalnız sahip, yalnız kendi hesabının gecikmiş dönemi, alıcı bilgisi dönmez', async () => {
    const period = new Date('2026-02-01T00:00:00Z');
    const findFirst = jest.fn().mockResolvedValue({ totalKurus: 100 });
    const tx = {
      billingProfile: { findUnique: jest.fn().mockResolvedValue(null) },
      subscription: { findUnique: jest.fn().mockResolvedValue({ status: 'PAST_DUE', currentPeriodEnd: period }) },
      payment: { findFirst },
    };
    const run = jest.fn((_ctx, fn) => fn(tx));
    const access = { isOwner: false };
    const service = new TerminalAccessController({ run } as never,
      { staff: async () => ({ accountId: 'hesap', access }) } as never, {} as never, {} as never, {} as never);
    expect(await service.subscription({} as never)).toEqual({ visible: false });
    expect(run).not.toHaveBeenCalled();
    access.isOwner = true;
    expect(await service.subscription({} as never)).toEqual({ visible: true, missing: true, due: true, payment: { totalKurus: 100 } });
    expect(run.mock.calls[0][0]).toEqual({ accountId: 'hesap' });
    for (const read of [tx.subscription.findUnique, tx.billingProfile.findUnique, findFirst]) {
      expect(read.mock.calls[0][0].where.accountId).toBe('hesap');
    }
    expect(findFirst.mock.calls[0][0].where).toMatchObject({ kind: 'RENEWAL', status: 'FAILED', periodStart: period });
  });

  it('A·P-97/05,10 · cihaz sırrı ve kod özettir, beş dakika sonunda yoklama kapanır', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:00Z'));
    try {
      const createMany = jest.fn().mockResolvedValue({ count: 1 });
      const tx = { posActivation: {
        deleteMany: jest.fn(), createMany,
        findUnique: jest.fn(() => ({ ...createMany.mock.calls[0][0].data[0], used: true })),
      } };
      const service = new PosTerminalsService({ run: (_ctx: unknown, fn: Function) => fn(tx) } as never, {} as never);
      const { deviceToken, expiresAt } = await service.startActivation('012345');
      expect(createMany.mock.calls[0][0].data).toEqual([{ codeHash: sha256('012345'), tokenHash: sha256(deviceToken), expiresAt }]);
      expect(expiresAt.getTime() - Date.now()).toBe(300000);
      expect(await service.activationStatus(deviceToken)).toEqual({ status: 'paired' });
      jest.advanceTimersByTime(300000);
      expect(await service.activationStatus(deviceToken)).toEqual({ status: 'expired' });
    } finally { jest.useRealTimers(); }
  });
});
