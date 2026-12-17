import { MODULE_KEYS } from '../modules/modules';
import { BillingAmountError, DEFAULT_PRICING, pricingFromEnv, quote, upgradeNetKurus } from './pricing';

describe('Şube ve modül tahsilat sınırları', () => {
  const fullYear = pricingFromEnv({ BILLING_PRICING_JSON: '{"yearlyFreeMonths":0}' });
  const periodStart = new Date('2027-01-01T00:00:00Z');
  const upgrade = {
    period: 'YEARLY' as const, periodStart, periodEnd: new Date('2028-01-01T00:00:00Z'),
    fromBranches: 1, toBranches: 500, toModules: MODULE_KEYS, now: periodStart,
  };
  const limitError = expect.objectContaining({ status: 400, message: expect.stringContaining('tutar') });

  it('500 şubenin 12 aylık net bedeli sığsa da KDV dahil 2.428.992.000 kuruşu reddeder', () => {
    expect(() => quote(fullYear, 500, 'YEARLY', MODULE_KEYS)).toThrow(BillingAmountError);
    expect(quote(fullYear, 500, 'MONTHLY', MODULE_KEYS).totalKurus).toBe(202_416_000);
    expect(quote(DEFAULT_PRICING, 500, 'YEARLY', MODULE_KEYS).totalKurus).toBe(2_024_160_000);
  });

  it('KDV yuvarlamasından sonra tam kayıt sınırını kabul eder, bir kuruş üstünü reddeder', () => {
    const pricing = { ...DEFAULT_PRICING, singleBranchMonthlyKurus: 1_789_569_706 };
    expect(quote(pricing, 1, 'MONTHLY').totalKurus).toBe(2_147_483_647);
    expect(() => quote({ ...pricing, singleBranchMonthlyKurus: 1_789_569_707 }, 1, 'MONTHLY')).toThrow(limitError);
  });

  it('küçük kalan fark uygun olsa bile yenilemede taşacak yükseltmeyi reddeder', () => {
    expect(() => upgradeNetKurus(fullYear, upgrade)).toThrow(limitError);
    const halfway = new Date('2027-07-02T12:00:00Z');
    expect(() => upgradeNetKurus(fullYear, { ...upgrade, now: halfway })).toThrow(limitError);
    expect(upgradeNetKurus(DEFAULT_PRICING, { ...upgrade, now: halfway })).toBe(842_905_000);
  });

  it('mevcut paket sınırı aşsa bile azaltmayı ve değişmeyen paketi engellemez', () => {
    const existing = { ...upgrade, fromBranches: 500, fromModules: MODULE_KEYS };
    expect(upgradeNetKurus(fullYear, existing)).toBe(0);
    expect(upgradeNetKurus(fullYear, { ...existing, toBranches: 499 })).toBe(0);
  });

  it('tam sayı hassasiyetini aşan modül farkını sunucu hatasına dönüştürmez', () => {
    const pricing = { ...fullYear, modulePricesKurus: { ...fullYear.modulePricesKurus, POS: Number.MAX_SAFE_INTEGER } };
    expect(() => upgradeNetKurus(pricing, upgrade)).toThrow(limitError);
  });
});
