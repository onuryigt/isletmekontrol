import { EventEmitter } from 'node:events';
import { UnauthorizedException } from '@nestjs/common';

import { DatabaseBusy } from '../db/pool';
import { PosBoardController, PosKitchenTerminalController } from './kitchen/kitchen.controller';
import { PosTerminalController } from './pos.controller';
import { PosCustomerDisplayController } from './printing/customer-display.controller';
import { RemoteApprovalService } from './remote-approval.service';

/** Yeniden denetim `check` ile yapılır: ilk çağrı akışı açar. */
const streams: Record<string, (check: jest.Mock, req: never, res: never) => Promise<unknown>> = {
  kasa: (check, req, res) => make(PosTerminalController, { auth: { staff: check }, events: bus }).stream('a', 's', req, res),
  mutfak: (check, req, res) => make(PosKitchenTerminalController, { kds: { kdsCtx: check }, events: bus }).kdsStream('a', req, res),
  garson: (check, req, res) => make(PosKitchenTerminalController, { auth: { staff: check }, events: bus, db: { run: async () => ({ role: 'POS', settings: {} }) } }).terminalStream('a', 's', req, res),
  numaratör: (check, req, res) => make(PosBoardController, { boards: { screen: check }, events: bus }).stream('k', req, res),
  'müşteri ekranı': (check, req, res) => make(PosCustomerDisplayController, { auth: { terminal: check }, events: bus, display: { assertDisplay: async () => undefined } }).stream('a', req, res),
};
const bus = { subscribe: () => () => undefined };
const make = <T>(type: { prototype: T }, deps: object): T => Object.assign(Object.create(type.prototype as object), deps) as T;

describe.each(Object.entries(streams))('Canlı akış: %s', (_name, open) => {
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { jest.useRealTimers(); });

  it('sistem yoğunken oturumu düşürmez, gerçek rette düşürür', async () => {
    const res = { status: jest.fn(), setHeader: jest.fn(), flushHeaders: jest.fn(), write: jest.fn(), end: jest.fn() };
    const check = jest.fn().mockResolvedValue({ branchId: 'b', terminalId: 't' });
    await open(check, new EventEmitter() as never, res as never);
    check.mockRejectedValue(new DatabaseBusy());
    await jest.advanceTimersByTimeAsync(6 * 60_000);
    expect(check.mock.calls.length).toBeGreaterThan(1);
    expect(res.end).not.toHaveBeenCalled();
    check.mockRejectedValue(new UnauthorizedException({ code: 'POS_SESSION_REQUIRED' }));
    await jest.advanceTimersByTimeAsync(6 * 60_000);
    expect(res.end).toHaveBeenCalledTimes(1);
    expect(res.write.mock.calls.flat().join('')).toMatch(/event: (session|gone)\n.*POS_SESSION_REQUIRED/);
  });
});

describe('Uzaktan onay', () => {
  const apply = (failure: Error) => {
    const update = jest.fn().mockResolvedValue({ result: 'FAILED' });
    const tx = { $executeRaw: jest.fn(), $queryRaw: jest.fn(), posApproval: { findFirst: async () => null }, posApprovalRequest: { findUnique: async () => ({ id: 'o', result: null }), update } };
    const run = jest.fn().mockRejectedValueOnce(failure).mockImplementation((_ctx: unknown, work: (t: unknown) => unknown) => work(tx));
    const service = make(RemoteApprovalService, { db: { run }, announce: () => undefined }) as unknown as { apply(row: object): Promise<unknown> };
    return { update, result: service.apply({ id: 'o', accountId: 'h', branchId: 'b', ticketId: 'a', action: 'DISCOUNT' }) };
  };

  it('sistem yoğunken verilen onay başarısız sayılmaz, zamanlayıcıya kalır; gerçek hatada sonuç yazılır', async () => {
    const busy = apply(new DatabaseBusy());
    expect(await busy.result).toBeNull();
    expect(busy.update).not.toHaveBeenCalled();
    const failed = apply(new Error('olmadı'));
    expect(await failed.result).toBe('FAILED');
    expect(failed.update).toHaveBeenCalledTimes(1);
  });

  it('zamanlayıcıda bir işletmenin kilidi ötekilerin onaylarını durdurmaz', async () => {
    const seen: string[] = [];
    const run = jest.fn().mockImplementation(async (ctx: { accountId?: string }) => {
      if (!ctx.accountId) return [{ id: 'kilitli' }, { id: 'öteki' }];
      seen.push(ctx.accountId);
      if (ctx.accountId === 'kilitli') throw new DatabaseBusy();
      return [];
    });
    await (make(RemoteApprovalService, { db: { run } }) as unknown as RemoteApprovalService).tick();
    expect(seen).toEqual(['kilitli', 'öteki']);
  });
});
