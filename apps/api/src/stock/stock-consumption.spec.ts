import { CONSUMPTION_TYPES, ConsumptionFacts, dailyUseOf, DEFAULT_HISTORY_DAYS, stockOutlook } from './stock-consumption';
import { dec } from './stock';

const facts = (over: Partial<Record<'net' | 'quantity' | 'historyDays', number | string>> & Partial<Omit<ConsumptionFacts, 'net'>> = {}) => {
  const { net = -28, quantity = 5, historyDays = 28, ...rest } = over;
  return { hasOutflow: true, production: false, transfer: false, tracked: true, salesGap: false, ...rest, net: dec(net), quantity: dec(quantity), historyDays: Number(historyDays) };
};
const empty = (state: string) => ({ state, daysLeft: null, dailyUse: null, historyDays: 28 });

describe('kritik ürünün kaç gün yeteceği', () => {
  it('ortak tüketim tanımı satın almanınkiyle aynıdır', () => {
    expect([...CONSUMPTION_TYPES]).toEqual(['SALE', 'SALE_REVERSAL', 'WASTE', 'WASTE_REVERSAL', 'TRANSFER_OUT']);
    expect(DEFAULT_HISTORY_DAYS).toBe(28);
  });

  it('gün sayısı bir ondalığa aşağı yuvarlanır, günlük tüketim üç ondalıktır', () => {
    expect(stockOutlook(facts())).toEqual({ state: 'DAYS', daysLeft: 5, dailyUse: 1, historyDays: 28 });
    expect(stockOutlook(facts({ quantity: 1, net: -1 }))).toEqual({ state: 'DAYS', daysLeft: 28, dailyUse: 0.036, historyDays: 28 });
    expect(stockOutlook(facts({ quantity: 1, net: -84 }))).toMatchObject({ daysLeft: 0.3, dailyUse: 3 });
    expect(stockOutlook(facts({ quantity: 1, net: -7, historyDays: 7 }))).toEqual({ state: 'DAYS', daysLeft: 1, dailyUse: 1, historyDays: 7 });
    expect(dailyUseOf(84, 28)).toBe(3);
  });

  it('çok küçük tüketim ve çok büyük miktar hata vermez', () => {
    const r = stockOutlook(facts({ quantity: '99999999999999.9999', net: '-0.0001', historyDays: 180 }));
    expect(r.state).toBe('DAYS');
    expect(Number.isFinite(r.daysLeft)).toBe(true);
    expect(r.dailyUse).toBe(0);
  });

  it('sıfır ve eksi miktar kayıtta bitmiştir; diğer her durumdan önce gelir', () => {
    const all = { salesGap: true, tracked: false, production: true, transfer: true, hasOutflow: false };
    expect(stockOutlook(facts({ quantity: 0, ...all }))).toEqual({ state: 'OUT', daysLeft: 0, dailyUse: null, historyDays: 28 });
    expect(stockOutlook(facts({ quantity: -3 }))).toEqual({ state: 'OUT', daysLeft: 0, dailyUse: null, historyDays: 28 });
  });

  it('hesaplanamayan durumlar sırayla denenir ve sayı vermez', () => {
    expect(stockOutlook(facts({ salesGap: true, tracked: false, production: true, transfer: true, hasOutflow: false }))).toEqual(empty('SALES_NOT_DEDUCTED'));
    expect(stockOutlook(facts({ tracked: false, production: true, transfer: true, hasOutflow: false }))).toEqual(empty('SHORT_HISTORY'));
    expect(stockOutlook(facts({ production: true, transfer: true, hasOutflow: false }))).toEqual(empty('PRODUCTION'));
    expect(stockOutlook(facts({ transfer: true, hasOutflow: false }))).toEqual(empty('TRANSFER'));
    expect(stockOutlook(facts({ hasOutflow: false }))).toEqual(empty('NO_USE'));
  });

  it('yalnız zayi, net sıfır ya da net giriş kayıtlı tüketim sayılmaz', () => {
    expect(stockOutlook(facts({ net: -4, hasOutflow: false }))).toEqual(empty('NO_USE'));
    expect(stockOutlook(facts({ net: 0 }))).toEqual(empty('NO_USE'));
    expect(stockOutlook(facts({ net: 2 }))).toEqual(empty('NO_USE'));
  });
});
