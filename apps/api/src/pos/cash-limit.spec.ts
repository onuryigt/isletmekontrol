import { cashOf, effectiveLimits, takeCash, type CashTake } from './cash-limit';

const row = (extra: object = {}) => ({ branchId: null, singleMode: null, singleLimit: null, tillLimit: null, ...extra });

describe('nakit sınırı kuralı', () => {
  it('şube alanı boşsa işletmenin değeri geçerlidir; kapalı ve 0 sınırı kaldırır', () => {
    const all = row({ singleMode: 'WARN', singleLimit: 700, tillLimit: 900 });
    expect(effectiveLimits([], 'b')).toEqual({ single: null, till: null });
    expect(effectiveLimits([all], 'b')).toEqual({ single: { mode: 'WARN', limit: 700 }, till: 900 });
    expect(effectiveLimits([all, row({ branchId: 'b', singleMode: 'OFF', singleLimit: 5 })], 'b')).toEqual({ single: null, till: 900 });
    expect(effectiveLimits([all, row({ branchId: 'b', tillLimit: 0 })], 'b')).toEqual({ single: { mode: 'WARN', limit: 700 }, till: null });
    expect(effectiveLimits([all, row({ branchId: 'b', singleMode: 'BLOCK', singleLimit: 100, tillLimit: 50 })], 'b')).toEqual({ single: { mode: 'BLOCK', limit: 100 }, till: 50 });
  });

  it('adisyonun bütün nakdi toplanır, düzeltilen ödeme iki kez sayılmaz', () => {
    const list = [{ id: '1', kind: 'CASH', amount: 5 }, { id: '2', kind: 'CARD', amount: 7 }, { id: '3', kind: 'CASH', amount: 11 }];
    expect(cashOf(list)).toBe(16);
    expect(cashOf(list, '3')).toBe(5);
  });

  it('eşit tutar geçer, bir kuruş fazlası engellenir; alınmış para yalnız işaretlenir', async () => {
    const upsert = jest.fn();
    const tx = { posCashLimit: { findMany: async () => [row({ singleMode: 'BLOCK', singleLimit: 100 })] }, posCashLimitBreach: { upsert } } as never;
    const take = (extra: Partial<CashTake>) => takeCash(tx, { accountId: 'a', businessId: 'i', branchId: 'b', staffName: 'x', source: 'TICKET', recordId: 'r', ownerId: 'o', before: 60, amount: 40, ...extra });
    await expect(take({})).resolves.toBeNull();
    await expect(take({ amount: 41 })).rejects.toMatchObject({ status: 422, response: { code: 'CASH_LIMIT_EXCEEDED', cashRemaining: 40 } });
    await expect(take({ before: 150, amount: 1 })).rejects.toMatchObject({ response: { cashRemaining: 0 } });
    expect(upsert).not.toHaveBeenCalled();
    await expect(take({ amount: 41, taken: 'OFFLINE' })).resolves.toEqual({ mode: 'BLOCK', limit: 100, cashTotal: 101, over: 1 });
    expect(upsert).toHaveBeenCalledTimes(1);
  });
});
