import { activeModules, entitledModules, STANDARD_MODULES } from '../modules/modules';
import { effectiveAccountState } from './account-state';
import { addFreePeriod, type FreeGrant, freeCreditKurus, freeRights } from './free-grants';
import { nextInvoicePreview } from './next-invoice';
import { pricingFromEnv, quote } from './pricing';

const P = pricingFromEnv({});
const day = (d: string) => new Date(`${d}T00:00:00Z`);
const grant = (module: string | null, from: string, to: string, branchId: string | null = null): FreeGrant => ({ module, branchId, startsAt: day(from), endsAt: day(to) });
const now = day('2027-02-10');

describe('ücretsiz süre', () => {
  it('gün, ay ve yıl ekler; ay sonu taşmaz', () => {
    expect(addFreePeriod(day('2027-01-31'), 1, 'MONTH')).toEqual(day('2027-02-28'));
    expect(addFreePeriod(day('2027-01-31'), 45, 'DAY')).toEqual(day('2027-03-17'));
    expect(addFreePeriod(day('2028-02-29'), 1, 'YEAR')).toEqual(day('2029-02-28'));
    expect(addFreePeriod(day('2027-11-15'), 14, 'MONTH')).toEqual(day('2029-01-15'));
  });

  it('biten deneme ve ödeme yerine geçer; askıyı ve kapatmayı geçersiz kılmaz', () => {
    const free = { freeAccessFrom: day('2027-02-01'), freeAccessUntil: day('2027-03-01') };
    expect(effectiveAccountState({ status: 'TRIAL', trialEndsAt: day('2027-02-01'), ...free }, now)).toEqual({ status: 'ACTIVE', granted: true });
    expect(effectiveAccountState({ status: 'ACTIVE', trialEndsAt: null, accessEndsAt: day('2027-02-01'), ...free }, now)).toEqual({ status: 'ACTIVE', granted: true });
    expect(effectiveAccountState({ status: 'TRIAL', trialEndsAt: day('2027-02-20'), ...free }, now)).toEqual({ status: 'TRIAL' });
    expect(effectiveAccountState({ status: 'SUSPENDED', trialEndsAt: null, ...free }, now).status).toBe('SUSPENDED');
    expect(effectiveAccountState({ status: 'READ_ONLY', trialEndsAt: null, ...free }, now).status).toBe('READ_ONLY');
    expect(effectiveAccountState({ status: 'ACTIVE', trialEndsAt: null, deletionScheduledFor: now, ...free }, now).reason).toBe('CLOSING');
    expect(effectiveAccountState({ status: 'TRIAL', trialEndsAt: day('2027-02-01'), ...free }, day('2027-03-01')).reason).toBe('TRIAL_ENDED');
    // Süre henüz başlamadıysa hesap açılmaz.
    expect(effectiveAccountState({ status: 'TRIAL', trialEndsAt: day('2027-01-01'), ...free }, day('2027-01-15')).reason).toBe('TRIAL_ENDED');
  });

  it('ek modülü ödeyen hesapta açar, süresi gelmeyeni ve biteni açmaz', () => {
    const base = { granted: false, all: false, bought: ['STOCK'] };
    const r = freeRights([grant('AI', '2027-02-01', '2027-03-01'), grant('BONUS', '2027-02-11', '2027-03-01'), grant('QR', '2027-01-01', '2027-02-10')], base, now);
    expect(r.keys).toEqual(['AI']);
    expect(r.blockedIn('a')).toEqual([]);
    expect(entitledModules('ACTIVE', { modules: ['STOCK'] }, r).keys).toEqual(['SALES', 'STOCK', 'AI', 'POS']);
  });

  it('tek şubeye verilen modül öteki şubede kapalı; bütün şubelere verilen ya da satın alınan kapanmaz', () => {
    const one = grant('QR', '2027-02-01', '2027-03-01', 'a');
    const base = { granted: false, all: false, bought: [] as string[] };
    const r = freeRights([one], base, now);
    expect([r.keys, r.blockedIn('a'), r.blockedIn('b')]).toEqual([['QR'], [], ['QR']]);
    expect(freeRights([one, grant('QR', '2027-02-01', '2027-03-01')], base, now).blockedIn('b')).toEqual([]);
    expect(freeRights([one], { ...base, bought: ['QR'] }, now).blockedIn('b')).toEqual([]);
    expect(freeRights([one], { ...base, all: true }, now)).toMatchObject({ keys: [] });
  });

  it('biten hesapta tek şubeye standart süre: orada satış açık, ötekinde yalnız geçmiş görünür', () => {
    const r = freeRights([grant(null, '2027-02-01', '2027-03-01', 'a')], { granted: true, all: false, bought: STANDARD_MODULES }, now);
    expect(r.blockedIn('a')).toEqual([]);
    expect(r.blockedIn('b')).toContain('POS');
    expect(r.blockedIn('b')).not.toContain('SALES');
    // Eski aboneliğin ek modülleri de biter; yalnız standart kalır.
    const keys = entitledModules('ACTIVE', { modules: ['STOCK', 'AI'] }, r);
    expect(keys.keys).toEqual(STANDARD_MODULES);
    expect(activeModules(['SALES', 'POS', 'STOCK'].map((module) => ({ module, enabled: true })), keys)).toEqual(['SALES', 'POS']);
  });

  describe('yenileme ücretinden düşme', () => {
    const period = { period: 'MONTHLY' as const, periodStart: day('2027-03-01'), periodEnd: day('2027-04-01') };
    const base = { ...period, branchIds: ['a', 'b'], branches: 2, modules: ['STOCK'] };

    it('bütün dönem ücretsizse kalemin tamamı, yarısı ücretsizse yarısı', () => {
      expect(freeCreditKurus(P, { ...base, grants: [grant(null, '2027-02-01', '2027-06-01')] })).toBe(158_000);
      expect(freeCreditKurus(P, { ...base, grants: [grant('STOCK', '2027-02-01', '2027-06-01')] })).toBe(2 * 36_000);
      const half = { module: 'STOCK', branchId: null, startsAt: day('2027-02-01'), endsAt: new Date('2027-03-16T12:00:00Z') };
      expect(freeCreditKurus(P, { ...base, grants: [half] })).toBe(36_000);
    });

    it('şubeye verilen yalnız o şubenin payını düşer, üst üste binen iki kez düşmez', () => {
      const a = grant(null, '2027-02-01', '2027-06-01', 'a');
      expect(freeCreditKurus(P, { ...base, grants: [a] })).toBe(79_000);
      expect(freeCreditKurus(P, { ...base, grants: [a, a, grant(null, '2027-02-01', '2027-06-01')] })).toBe(158_000);
      expect(freeCreditKurus(P, { ...base, grants: [grant(null, '2027-02-01', '2027-06-01', 'arşiv')] })).toBe(0);
      // Satın alınmamış modülün ücretsiz süresi faturayı düşürmez.
      expect(freeCreditKurus(P, { ...base, grants: [grant('AI', '2027-02-01', '2027-06-01')] })).toBe(0);
    });

    it('yıllıkta ödenen ay sayısı üzerinden oranlar; dönem dışı sayılmaz', () => {
      const year = { ...base, period: 'YEARLY' as const, periodStart: day('2027-01-01'), periodEnd: day('2028-01-01'), modules: [] };
      expect(freeCreditKurus(P, { ...year, grants: [grant(null, '2026-01-01', '2029-01-01')] })).toBe(quote(P, 2, 'YEARLY').netKurus);
      expect(freeCreditKurus(P, { ...year, grants: [grant(null, '2027-01-01', '2027-03-15')] })).toBe(Math.round((1_580_000 * 73) / 365));
      expect(freeCreditKurus(P, { ...year, grants: [grant(null, '2028-01-01', '2029-01-01')] })).toBe(0);
    });

    it('fatura önizlemesinde ücretsiz süre ayrı satır; kalemlerin toplamı çekilecek tutar', () => {
      const q = quote(P, 2, 'MONTHLY', ['STOCK']);
      const free = { ...q, discountKurus: 79_000, netKurus: q.netKurus - 79_000 };
      const n = nextInvoicePreview(free, { branchLimit: 2, period: 'MONTHLY', modules: ['STOCK'], currentPeriodStart: day('2027-02-01'), currentPeriodEnd: day('2027-03-01') }, [], (k) => k);
      expect(n.lines).toEqual([
        { key: 'BASE', label: 'Temel ücret (2 şube)', netKurus: 158_000 }, { key: 'STOCK', label: 'STOCK', netKurus: 72_000 }, { key: 'FREE', label: 'Ücretsiz süre', netKurus: -79_000 },
      ]);
      expect(n.lines.reduce((s, l) => s + l.netKurus, 0)).toBe(n.netKurus);
    });
  });
});
