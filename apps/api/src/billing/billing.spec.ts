import { accessEndsAt, effectiveAccountState } from './account-state';
import { isValidTckn } from './billing.service';
import { DisabledPaymentProvider, FakePaymentProvider, paymentProviderFromEnv } from './payment-provider';
import { addPeriod, DEFAULT_PRICING, monthlyNetKurus, pricingFromEnv, quote, upgradeNetKurus } from './pricing';

const P = DEFAULT_PRICING;
const buyer = { name: 'A', email: 'a@ornek.test', taxId: '1234567890', address: 'Adres', city: 'İstanbul' };

describe('fiyat', () => {
  it('1 şube 990, 2–9 şube şube başı 790, 10. şubeden sonrası 590 (KDV hariç)', () => {
    expect(monthlyNetKurus(P, 1)).toBe(99_000);
    expect(monthlyNetKurus(P, 2)).toBe(158_000);
    expect(monthlyNetKurus(P, 9)).toBe(711_000);
    expect(monthlyNetKurus(P, 10)).toBe(770_000);
    expect(monthlyNetKurus(P, 12)).toBe(711_000 + 3 * 59_000);
    expect(() => monthlyNetKurus(P, 0)).toThrow();
  });

  it('KDV ayrı eklenir; yıllık 10 ay fiyatına', () => {
    expect(quote(P, 1, 'MONTHLY')).toMatchObject({ netKurus: 99_000, taxKurus: 19_800, totalKurus: 118_800, savingKurus: 0 });
    expect(quote(P, 1, 'YEARLY')).toMatchObject({ netKurus: 990_000, taxKurus: 198_000, totalKurus: 1_188_000, savingKurus: 198_000 });
    expect(quote(P, 3, 'MONTHLY').perBranchMonthlyKurus).toBe(79_000);
  });

  it('ayar ortam değişkeniyle değişir; bilinmeyen alan ve hatalı değer reddedilir', () => {
    expect(pricingFromEnv({}).singleBranchMonthlyKurus).toBe(99_000);
    const c = pricingFromEnv({ BILLING_PRICING_JSON: '{"singleBranchMonthlyKurus":109000,"trialDays":30}' });
    expect(c.singleBranchMonthlyKurus).toBe(109_000);
    expect(c.trialDays).toBe(30);
    expect(c.multiBranchMonthlyKurus).toBe(79_000);
    expect(() => pricingFromEnv({ BILLING_PRICING_JSON: '{"bedava":1}' })).toThrow(/bilinmeyen/);
    expect(() => pricingFromEnv({ BILLING_PRICING_JSON: '{"trialDays":-1}' })).toThrow();
    expect(() => pricingFromEnv({ BILLING_PRICING_JSON: 'x' })).toThrow();
  });

  it('dönem sonu ay sonunu taşırmaz', () => {
    expect(addPeriod(new Date('2027-01-31T10:00:00Z'), 'MONTHLY').toISOString()).toBe('2027-02-28T10:00:00.000Z');
    expect(addPeriod(new Date('2028-01-31T10:00:00Z'), 'MONTHLY').toISOString()).toBe('2028-02-29T10:00:00.000Z');
    expect(addPeriod(new Date('2027-03-15T00:00:00Z'), 'YEARLY').toISOString()).toBe('2028-03-15T00:00:00.000Z');
  });

  it('dönem ortasında şube artırma farkı kalan süreye göre', () => {
    const periodStart = new Date('2027-01-01T00:00:00Z');
    const periodEnd = new Date('2027-01-31T00:00:00Z');
    const args = { fromBranches: 1, toBranches: 2, period: 'MONTHLY' as const, periodStart, periodEnd };
    expect(upgradeNetKurus(P, { ...args, now: new Date('2027-01-16T00:00:00Z') })).toBe(29_500);
    expect(upgradeNetKurus(P, { ...args, now: periodStart })).toBe(59_000);
    expect(upgradeNetKurus(P, { ...args, now: periodEnd })).toBe(0);
    expect(upgradeNetKurus(P, { ...args, toBranches: 1, now: periodStart })).toBe(0);
  });

  it('modüller şube başına eklenir; yıllıkta da 10 ay', () => {
    const q = quote(P, 2, 'YEARLY', ['BONUS', 'SALES', 'LOYALTY']);
    // Satış ve kasa her abonelikte var: ayrı satır ve ücret oluşturmaz.
    expect(q.modules).toEqual(['BONUS', 'LOYALTY']);
    expect(q.baseMonthlyNetKurus).toBe(158_000);
    expect(q.monthlyNetKurus).toBe(158_000 + 2 * 29_000 + 2 * 19_000);
    expect(q.netKurus).toBe(q.monthlyNetKurus * 10);
    expect(q.perBranchMonthlyKurus).toBe(79_000 + 29_000 + 19_000);
    expect(quote(P, 1, 'MONTHLY').moduleLines).toEqual([]);
  });

  it('dönem ortasında modül ekleme farkı kalan süreye göre; çıkarma ücretsiz', () => {
    const base = { fromBranches: 2, toBranches: 2, period: 'MONTHLY' as const, periodStart: new Date('2027-01-01T00:00:00Z'), periodEnd: new Date('2027-01-31T00:00:00Z') };
    expect(upgradeNetKurus(P, { ...base, fromModules: ['SALES'], toModules: ['SALES', 'BONUS'], now: new Date('2027-01-16T00:00:00Z') })).toBe(19_000);
    expect(upgradeNetKurus(P, { ...base, fromModules: ['SALES', 'BONUS'], toModules: ['SALES'], now: base.periodStart })).toBe(0);
    // Şube artarken modüller de yeni şube için ücretlenir.
    expect(upgradeNetKurus(P, { ...base, toBranches: 3, fromModules: ['LOYALTY'], toModules: ['LOYALTY'], now: base.periodStart })).toBe(79_000 + 29_000);
  });

  it('438 şubede yıllık Stok eklerken tam yarım kuruşu yukarı yuvarlar', () => {
    const periodStart = new Date('2027-01-01T00:00:00Z');
    const periodEnd = new Date('2028-01-01T00:00:00Z');
    const charge = (elapsedMs: number) => upgradeNetKurus(P, {
      fromBranches: 438, toBranches: 438, toModules: ['STOCK'], period: 'YEARLY',
      periodStart, periodEnd, now: new Date(periodStart.getTime() + elapsedMs),
    });
    // 157.680.000 kuruş / 31.536.000.000 ms = her 200 ms için 1 kuruş.
    expect(charge(99)).toBe(157_680_000);
    expect(charge(100)).toBe(157_680_000);
    expect(charge(101)).toBe(157_679_999);
  });

  it('tekrarlı modül anahtarını teklif ve dönem farkında aynı şekilde tek sayar', () => {
    const periodStart = new Date('2027-01-01T00:00:00Z');
    const periodEnd = addPeriod(periodStart, 'MONTHLY');
    const args = { fromBranches: 30, toBranches: 30, period: 'MONTHLY' as const, periodStart, periodEnd, now: periodStart };
    const expected = quote(P, 30, 'MONTHLY', ['STOCK', 'BONUS']).netKurus - quote(P, 30, 'MONTHLY', ['STOCK']).netKurus;
    expect(expected).toBe(30 * 19_000);
    expect(upgradeNetKurus(P, { ...args, fromModules: ['STOCK', 'STOCK'], toModules: ['STOCK', 'BONUS'] })).toBe(expected);
    expect(upgradeNetKurus(P, { ...args, fromModules: ['STOCK'], toModules: ['STOCK', 'BONUS', 'BONUS'] })).toBe(expected);
  });

  it.each([null, false, 0, '', []].map(value => ({ value })))('bozuk fiyat listesi %j için varsayılan bedelle satışa izin vermez', ({ value: modulePricesKurus }) => {
    expect(() => pricingFromEnv({ BILLING_PRICING_JSON: JSON.stringify({modulePricesKurus}) })).toThrow(/modulePricesKurus/);
  });

  it('modül fiyatı ortam değişkeniyle tek tek değişir; bilinmeyen modül ve hatalı değer reddedilir', () => {
    const c = pricingFromEnv({ BILLING_PRICING_JSON: '{"modulePricesKurus":{"SALES":34900}}' });
    expect(c.modulePricesKurus).toEqual({ SALES: 34_900, BONUS: 19_000, POS_HUB: 39_000, FINANCE: 34_000, STOCK: 36_000, API_ACCESS: 19_000, LOYALTY: 29_000, AI: 24_000, POS: 0, QR: 19_000, CHANNELS: 19_000, RESERVATION: 19_000 });
    expect(() => pricingFromEnv({ BILLING_PRICING_JSON: '{"modulePricesKurus":{"STOK":1}}' })).toThrow(/bilinmeyen modül/);
    expect(() => pricingFromEnv({ BILLING_PRICING_JSON: '{"modulePricesKurus":{"SALES":-5}}' })).toThrow();
  });
});

describe('hesap durumu', () => {
  const now = new Date('2027-01-10T00:00:00Z');
  const past = new Date('2027-01-09T00:00:00Z');
  const future = new Date('2027-01-11T00:00:00Z');

  it('deneme bitince salt okunur', () => {
    expect(effectiveAccountState({ status: 'TRIAL', trialEndsAt: future }, now)).toEqual({ status: 'TRIAL' });
    expect(effectiveAccountState({ status: 'TRIAL', trialEndsAt: past }, now)).toEqual({ status: 'READ_ONLY', reason: 'TRIAL_ENDED' });
  });

  it('ücretli erişim bitince salt okunur', () => {
    expect(effectiveAccountState({ status: 'ACTIVE', trialEndsAt: past, accessEndsAt: future }, now).status).toBe('ACTIVE');
    expect(effectiveAccountState({ status: 'ACTIVE', trialEndsAt: past, accessEndsAt: past }, now)).toEqual({
      status: 'READ_ONLY',
      reason: 'SUBSCRIPTION_ENDED',
    });
    expect(effectiveAccountState({ status: 'ACTIVE', trialEndsAt: null, accessEndsAt: null }, now).status).toBe('ACTIVE');
  });

  it('elle verilen durumlar korunur, bilinmeyen durum askıya düşer', () => {
    expect(effectiveAccountState({ status: 'SUSPENDED', trialEndsAt: future }, now).status).toBe('SUSPENDED');
    expect(effectiveAccountState({ status: 'READ_ONLY', trialEndsAt: future }, now).status).toBe('READ_ONLY');
    expect(effectiveAccountState({ status: 'X', trialEndsAt: future }, now).status).toBe('SUSPENDED');
  });

  it('kapatma talebi olan hesap salt okunur; askıdaki askıda kalır', () => {
    expect(effectiveAccountState({ status: 'ACTIVE', trialEndsAt: null, accessEndsAt: future, deletionScheduledFor: future }, now)).toEqual({
      status: 'READ_ONLY',
      reason: 'CLOSING',
    });
    expect(effectiveAccountState({ status: 'SUSPENDED', trialEndsAt: null, deletionScheduledFor: future }, now).status).toBe('SUSPENDED');
  });

  it('iptalde ek süre yok', () => {
    const end = new Date('2027-02-01T00:00:00Z');
    expect(accessEndsAt(end, { graceDays: 3, canceled: false }).toISOString()).toBe('2027-02-04T00:00:00.000Z');
    expect(accessEndsAt(end, { graceDays: 3, canceled: true })).toEqual(end);
  });
});

describe('T.C. kimlik numarası', () => {
  it('sağlama kuralı', () => {
    expect(isValidTckn('10000000146')).toBe(true);
    expect(isValidTckn('10000000145')).toBe(false);
    expect(isValidTckn('01000000146')).toBe(false);
    expect(isValidTckn('1234')).toBe(false);
  });
});

describe('ödeme sağlayıcısı', () => {
  it('üretimde varsayılan kapalı; sahte sağlayıcı üretimde açılamaz', () => {
    expect(paymentProviderFromEnv({ NODE_ENV: 'production' })).toBeInstanceOf(DisabledPaymentProvider);
    expect(() => paymentProviderFromEnv({ NODE_ENV: 'production', PAYMENT_DRIVER: 'fake' })).toThrow();
    expect(paymentProviderFromEnv({ NODE_ENV: 'development' })).toBeInstanceOf(FakePaymentProvider);
    expect(() => paymentProviderFromEnv({ PAYMENT_DRIVER: 'iyzico' })).toThrow();
  });

  it('kapalı sağlayıcı ödeme almaz', async () => {
    const p: import('./payment-provider').PaymentProvider = new DisabledPaymentProvider();
    expect(p.enabled).toBe(false);
    await expect(
      p.startCheckout({ accountId: 'a', reference: 'r', description: 'd', totalKurus: 1, currency: 'TRY', buyer, returnUrl: 'x', callbackUrl: 'y' }),
    ).rejects.toThrow();
  });

  it('sahte sağlayıcı: sonuç sırası, kayıtlı kart, imzalı bildirim', async () => {
    const p = new FakePaymentProvider('succeed', 'gizli');
    const req = { accountId: 'a', reference: 'r', description: 'd', totalKurus: 100, currency: 'TRY' as const, buyer };
    const first = await p.startCheckout({ ...req, returnUrl: 'https://x/panel/abonelik', callbackUrl: 'https://x/api/billing/return/fake' });
    expect(first.kind).toBe('completed');
    if (first.kind !== 'completed' || !first.result.ok) throw new Error('beklenmedik');
    expect(first.result.paymentMethodRef).toMatch(/^fake_pm_/);

    p.nextOutcomes.push('fail');
    expect((await p.chargeSaved(first.result.paymentMethodRef!, req)).ok).toBe(false);
    expect((await p.chargeSaved(first.result.paymentMethodRef!, req)).ok).toBe(true);
    expect((await p.chargeSaved('baska_kart', req)).ok).toBe(false);

    p.nextOutcomes.push('redirect');
    const r = await p.startCheckout({ ...req, returnUrl: 'https://x/panel/abonelik', callbackUrl: 'https://x/api/billing/return/fake' });
    expect(r.kind).toBe('redirect');

    const body = { accountId: 'a', providerRef: 'fake_1', ok: true };
    expect(await p.parseEvent({}, body)).toBeNull();
    expect(await p.parseEvent({ 'x-fake-signature': 'yanlis' }, body)).toBeNull();
    expect((await p.parseEvent({ 'x-fake-signature': 'gizli' }, body))?.result.ok).toBe(true);
    expect(await new FakePaymentProvider().parseEvent({ 'x-fake-signature': '' }, body)).toBeNull();
  });
});
