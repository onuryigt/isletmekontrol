import { allowedBusinessDates, evaluate, expectationAllowed, normalizeMatch, summarize, toKurus, toTl, type EntryInput } from './counts';

const cash = (over: Partial<EntryInput> = {}): EntryInput => ({
  kind: 'CASH',
  expectation: 'SALES',
  openingAmount: 50_000,
  productMatch: [],
  tolerance: 1_000,
  counted: 0,
  received: null,
  cashOutTotal: 0,
  ...over,
});
const item = (over: Partial<EntryInput> = {}): EntryInput => ({
  kind: 'ITEM',
  expectation: 'PREVIOUS',
  openingAmount: null,
  productMatch: [],
  tolerance: null,
  counted: 0,
  received: null,
  cashOutTotal: 0,
  ...over,
});
const on = { salesModuleOn: true, previousCounted: null, sales: null };

describe('kör sayım hesabı', () => {
  it('nakit: açılış + nakit satış − kasadan çıkan', () => {
    const r = evaluate(cash({ counted: 63_000, cashOutTotal: 2_000 }), { ...on, sales: 15_000 });
    expect(r).toEqual({ expected: 63_000, difference: 0, flagged: false, reason: null });
  });

  it('nakit: tolerans aşılırsa işaretlenir, eşitse işaretlenmez', () => {
    expect(evaluate(cash({ counted: 51_000 }), { ...on, sales: 0 }).flagged).toBe(false);
    const short = evaluate(cash({ counted: 48_999 }), { ...on, sales: 0 });
    expect(short).toMatchObject({ difference: -1_001, flagged: true });
  });

  it('satış modülü kapalıysa nakitte beklenen hesaplanmaz', () => {
    expect(evaluate(cash({ counted: 1 }), { ...on, salesModuleOn: false })).toEqual({
      expected: null,
      difference: null,
      flagged: false,
      reason: 'SALES_MODULE_OFF',
    });
  });

  it('ürün: önceki sayım + gelen', () => {
    const r = evaluate(item({ counted: 25, received: 20 }), { ...on, previousCounted: 10 });
    expect(r).toMatchObject({ expected: 30, difference: -5, flagged: true });
  });

  it('ürün: önceki sayım yoksa beklenen yok', () => {
    expect(evaluate(item({ counted: 3 }), on).reason).toBe('NO_PREVIOUS');
  });

  it('ürün: satıştan beklenen satılanı düşer, ondalıklı miktar yuvarlanır', () => {
    const r = evaluate(item({ expectation: 'SALES', productMatch: ['Simit'], counted: 12.7, tolerance: 0.5 }), { ...on, previousCounted: 20, sales: 7.1 });
    expect(r).toMatchObject({ expected: 12.9, difference: -0.2, flagged: false });
  });

  it('ürün: satıştan beklenende eşleşme yoksa ya da modül kapalıysa beklenen yok', () => {
    expect(evaluate(item({ expectation: 'SALES', counted: 1 }), { ...on, previousCounted: 5 }).reason).toBe('NO_PRODUCT_MATCH');
    expect(evaluate(item({ expectation: 'SALES', productMatch: ['x'], counted: 1 }), { ...on, salesModuleOn: false, previousCounted: 5 }).reason).toBe(
      'SALES_MODULE_OFF',
    );
  });

  it('takip edilmeyen kalem', () => {
    expect(evaluate(item({ expectation: 'NONE', counted: 4 }), on).reason).toBe('NOT_TRACKED');
  });

  it('nakit kalemde yalnızca satıştan ya da hiç beklenen olabilir', () => {
    expect(expectationAllowed('CASH', 'SALES')).toBe(true);
    expect(expectationAllowed('CASH', 'NONE')).toBe(true);
    expect(expectationAllowed('CASH', 'PREVIOUS')).toBe(false);
    expect(expectationAllowed('ITEM', 'PREVIOUS')).toBe(true);
  });

  it('eşleşme listesi kırpılır ve tekrarlar atılır', () => {
    expect(normalizeMatch(['  Simit ', 'simit', 'Su  500ml', ''])).toEqual(['Simit', 'Su 500ml']);
  });

  it('girilebilecek iş günleri: bugün ve dün', () => {
    expect(allowedBusinessDates('2027-01-01')).toEqual(['2027-01-01', '2026-12-31']);
  });

  it('özet ve para çevirisi', () => {
    expect(summarize([
      { kind: 'CASH', difference: -500, flagged: true },
      { kind: 'ITEM', difference: 1, flagged: false },
      { kind: 'CASH', difference: null, flagged: false },
    ])).toEqual({ items: 3, flagged: 1, cashDifference: -500 });
    expect(toKurus(12.345)).toBe(1235);
    expect(toTl(1235)).toBe(12.35);
  });
});
