import { isStockOutReason, nextReason, readReason, STOCK_OUT_REASONS, summarizeReasons } from './stock-out-reasons';

describe('P1 tükendi kapatma sebepleri', () => {
  it('yalnız tanımlı sebepleri kabul eder', () => {
    expect(STOCK_OUT_REASONS).toEqual(['NOT_DELIVERED', 'SOLD_OUT', 'MACHINE_FAULT', 'MERGED_MENU', 'CLOSED_PERMANENTLY']);
    expect(isStockOutReason('SOLD_OUT')).toBe(true);
    expect(isStockOutReason('sold_out')).toBe(false);
    expect(isStockOutReason(null)).toBe(false);
    expect(readReason('BOGUS')).toBeNull();
    expect(readReason(undefined)).toBeNull();
  });

  it('yeniden işaretlemede verilmeyen sebep eskisini korur, null siler', () => {
    expect(nextReason('MACHINE_FAULT', undefined)).toBe('MACHINE_FAULT');
    expect(nextReason('MACHINE_FAULT', null)).toBeNull();
    expect(nextReason('MACHINE_FAULT', 'SOLD_OUT')).toBe('SOLD_OUT');
    expect(nextReason(undefined, undefined)).toBeNull();
  });

  it('özet sebebe göre sabit sırayla sayar, sebepsizleri en sona koyar', () => {
    const s = summarizeReasons([
      { branchId: 'a', reason: null },
      { branchId: 'a', reason: 'SOLD_OUT' },
      { branchId: 'b', reason: 'NOT_DELIVERED' },
      { branchId: 'b', reason: 'SOLD_OUT' },
      { branchId: 'b', reason: 'BOGUS' },
    ]);
    expect(s.total).toBe(5);
    expect(s.reasons).toEqual([
      { reason: 'NOT_DELIVERED', count: 1 },
      { reason: 'SOLD_OUT', count: 2 },
      { reason: 'NONE', count: 2 },
    ]);
    expect(s.branches).toEqual([
      { branchId: 'a', count: 2 },
      { branchId: 'b', count: 3 },
    ]);
  });

  it('boş listede sıfır döner', () => {
    expect(summarizeReasons([])).toEqual({ total: 0, reasons: [], branches: [] });
  });
});
