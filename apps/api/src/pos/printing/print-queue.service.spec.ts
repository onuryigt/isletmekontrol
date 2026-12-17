import { PosPrintQueueService } from './print-queue.service';

describe('yazdırma kuyruğu zamanlayıcısı', () => {
  it('köprüsüz işlerle dolu ilk sayfa yeni baskıyı ve zaman aşımı denetimini engellemez', async () => {
    const createdAt = new Date('2026-01-01T00:00:00Z');
    const stalled = Array.from({ length: 500 }, (_, i) => ({
      id: String(i).padStart(3, '0'), createdAt, status: 'PENDING', errorCode: 'NO_BRIDGE', printerId: 'çevrimdışı',
    }));
    const findMany = jest.fn()
      .mockResolvedValueOnce(stalled)
      .mockResolvedValueOnce([
        { id: '500', createdAt, status: 'PENDING', printerId: 'çevrimiçi' },
        { id: '501', createdAt, status: 'DISPATCHED', printerId: 'çevrimiçi' },
      ]);
    const tx = {
      posPrintJob: { findMany },
      posPrinter: { findMany: async () => [{ id: 'çevrimdışı', connection: 'USB', archivedAt: null }] },
    };
    const db = { run: (_: unknown, run: (tx: unknown) => unknown) => run(tx) };
    const service = new PosPrintQueueService(db as never, { findForPrinter: () => null } as never, null as never, null as never);
    const dispatch = jest.spyOn(service, 'dispatch').mockResolvedValue(undefined);
    const timeout = jest.spyOn(service as unknown as { timeoutCheck: (...args: unknown[]) => Promise<boolean> }, 'timeoutCheck').mockResolvedValue(true);

    await expect(service.tickAccount('hesap', createdAt)).resolves.toEqual({ dispatched: 1, timedOut: 1 });
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith('hesap', '500', createdAt);
    expect(timeout).toHaveBeenCalledWith('hesap', '501', createdAt);
    expect(findMany.mock.calls[1][0].where.AND).toEqual([{ OR: [
      { createdAt: { gt: createdAt } },
      { createdAt, id: { gt: '499' } },
    ] }]);
  });
});

describe('köprünün çektiği yazdırma işleri', () => {
  it.each([199, 200])('%i onay beklerken yanıta girmeyecek fişe zaman aşımı başlatmaz', async (count) => {
    const old = Array.from({ length: count }, (_, i) => ({ id: String(i), printerId: 'p' }));
    const pending = [{ id: 'ilk', printerId: 'p' }, { id: 'ikinci', printerId: 'p' }];
    const assigned = { accountId: 'hesap', branchId: 'şube', bridgeTerminalId: 'köprü', status: 'DISPATCHED' };
    const findMany = jest.fn().mockResolvedValueOnce(old).mockImplementation(({ where, take }) => {
      if (where.status === 'PENDING') return pending.slice(0, take);
      // Başka bir istek de eşzamanlı olarak yeni iş dağıttı.
      return [...old, ...pending].filter(j => where.id.in.includes(j.id));
    });
    const tx = {
      posPrintJob: { findMany },
      posPrinter: { findMany: async () => [{ id: 'p' }] },
    };
    const db = { run: (_: unknown, run: (tx: unknown) => unknown) => run(tx) };
    const registry = { get: () => ({}), canPrint: () => true };
    const service = new PosPrintQueueService(db as never, registry as never, null as never, null as never);
    const dispatch = jest.spyOn(service, 'dispatch').mockResolvedValue(undefined);
    const jobs = await service.pullForBridge('hesap', 'şube', 'köprü');
    expect(findMany.mock.calls[0][0]).toMatchObject({ where: assigned, take: 200 });
    expect(dispatch.mock.calls.map(c => c[1])).toEqual(count === 199 ? ['ilk'] : []);
    const ids = [...old, ...pending.slice(0, 200 - count)].map(j => j.id);
    expect(findMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: { ...assigned, id: { in: ids } } }));
    expect(jobs.map(j => j.id)).toEqual(ids);
  });
});
