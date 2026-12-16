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
