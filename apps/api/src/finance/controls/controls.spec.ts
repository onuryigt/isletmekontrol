/**
 * u-muhasebe saf kuralları: fiyat sapması, beyanname dönemi, maliyet sıçraması,
 * adisyon fişi, e-Adisyon XML ve itiraz bağlantısı.
 */
import { ticketEntry } from '../../accounting/ticket-journal';
import type { AccountRef } from '../../accounting/accounting';
import { eAdisyonXml } from '../../sales/e-adisyon';
import { disputeLinkScope, disputeLinkToken, disputeMail } from '../party-relations/dispute-mail';
import { comparablePrevious, costJump, deviationPct, dueSendRetryAt, monthsBetween, overThreshold, plusDaysIso, vatPeriodRange } from './controls';

describe('vade hatırlatması yeniden deneme zamanı (k5-finans B13)', () => {
  const at = new Date('2027-01-10T10:00:00.000Z');
  const min = (m: number) => new Date(at.getTime() + m * 60_000).toISOString();
  it('PENDING 15 dk sonra; FAILED artan aralıkla; 3. başarısızdan sonra ve SENT için yok', () => {
    expect(dueSendRetryAt({ status: 'PENDING', attempts: 1, lastAttemptAt: at })?.toISOString()).toBe(min(15));
    expect(dueSendRetryAt({ status: 'FAILED', attempts: 1, lastAttemptAt: at })?.toISOString()).toBe(min(15));
    expect(dueSendRetryAt({ status: 'FAILED', attempts: 2, lastAttemptAt: at })?.toISOString()).toBe(min(30));
    expect(dueSendRetryAt({ status: 'FAILED', attempts: 3, lastAttemptAt: at })).toBeNull();
    expect(dueSendRetryAt({ status: 'SENT', attempts: 1, lastAttemptAt: at })).toBeNull();
  });
});

describe('fiyat sapması (A8)', () => {
  it('yüzdeyi bir ondalıkla hesaplar, eşiği mutlak değerle karşılaştırır', () => {
    expect(deviationPct(1150, 1000)).toBe(15);
    expect(deviationPct(800, 1000)).toBe(-20);
    expect(deviationPct(100, 0)).toBeNull();
    expect(overThreshold(-20, 15)).toBe(true);
    expect(overThreshold(14.9, 15)).toBe(false);
    expect(overThreshold(null, 0)).toBe(false);
  });
});

describe('beyanname dönemi (B5)', () => {
  it('aylık ve üç aylık aralığı verir, çeyrek başı dışını reddeder', () => {
    expect(vatPeriodRange('2026-02', 'MONTHLY')).toEqual({ start: '2026-02-01', end: '2026-02-28', label: 'Şubat 2026' });
    expect(vatPeriodRange('2026-10', 'QUARTERLY')).toEqual({ start: '2026-10-01', end: '2026-12-31', label: '2026 4. çeyrek' });
    expect(vatPeriodRange('2026-11', 'QUARTERLY')).toHaveProperty('error');
    expect(vatPeriodRange('2026-13', 'MONTHLY')).toHaveProperty('error');
    expect(vatPeriodRange('26-1', 'MONTHLY')).toHaveProperty('error');
  });

  it('dönemin aylarını ve gün eklemeyi yıl geçişinde doğru sayar', () => {
    expect(monthsBetween('2026-11-01', '2027-01-31')).toEqual(['2026-11', '2026-12', '2027-01']);
    expect(plusDaysIso('2026-12-30', 3)).toBe('2027-01-02');
  });
});

describe('maliyet sıçraması (A15)', () => {
  it('canlı maliyet son kayıttan farklıysa son kaydı, aynıysa öncekini taban alır; yalnız artışı işaretler', () => {
    expect(costJump(1200, [1000, 900], 10)).toMatchObject({ costBaseline: 1000, costChangePct: 20, costJump: true });
    expect(costJump(1000, [1000, 900], 10)).toMatchObject({ costBaseline: 900, costChangePct: 11.1, costJump: true });
    expect(costJump(800, [1000], 10)).toMatchObject({ costChangePct: -20, costJump: false });
    expect(costJump(1000, [], 10)).toMatchObject({ costBaseline: null, costChangePct: null, costJump: false });
  });
});

describe('adisyon bazında satış fişi (B2)', () => {
  const vat = (rate: number): AccountRef => ({ code: `391.${rate}`, name: `KDV %${rate}` }) as AccountRef;
  const sale = {
    id: 's1',
    receiptNo: 'A-17',
    externalId: 'ext-17',
    day: '2026-12-01',
    type: 'SALE' as const,
    branchName: 'Kadıköy',
    tableName: 'Masa 4',
    items: [
      { total: 2000, taxRateBp: 1000, treat: false, nonRevenue: false },
      { total: 1000, taxRateBp: 2000, treat: false, nonRevenue: false },
      { total: 500, taxRateBp: 1000, treat: true, nonRevenue: false },
    ],
    payments: [
      { method: 'CASH', amount: 1000 },
      { method: 'CARD', amount: 2000 },
    ],
  };

  it('ödemeler borçta, oran başına satış ve KDV alacakta; fiş dengeli', () => {
    const e = ticketEntry(sale, new Map(), vat)!;
    expect(e.source).toBe('TICKET');
    expect(e.documentNo).toBe('A-17');
    expect(e.description).toBe('Adisyon A-17 · Masa 4');
    const debit = e.lines.reduce((a, l) => a + l.debit, 0);
    const credit = e.lines.reduce((a, l) => a + l.credit, 0);
    expect(debit).toBe(3000);
    expect(credit).toBe(3000);
    expect(e.lines.find((l) => l.text === 'KDV %10')?.credit).toBe(182);
    expect(e.lines.find((l) => l.text === 'KDV %20')?.credit).toBe(167);
  });

  it('iade adisyonda borç ve alacak yer değiştirir; ödemesiz adisyon fiş üretmez', () => {
    const r = ticketEntry({ ...sale, type: 'RETURN' }, new Map(), vat)!;
    expect(r.lines.filter((l) => l.text === 'Satış %10')[0].debit).toBeGreaterThan(0);
    expect(ticketEntry({ ...sale, payments: [] }, new Map(), vat)).toBeNull();
  });
});

describe('e-Adisyon XML (A1)', () => {
  it('ikramı dışarıda bırakır, KDV dökümü ve özel karakterler doğru', () => {
    const xml = eAdisyonXml({
      id: '11111111-1111-4111-8111-111111111111',
      no: 'A-17',
      issuedAt: new Date('2026-12-01T09:30:00Z'),
      type: 'SALE',
      tableName: 'Masa <4>',
      guestCount: 2,
      staffName: 'Ali',
      seller: { name: 'Yılmaz & Kafe', taxNumber: '1234567890', taxOffice: 'Kadıköy', address: null, branchName: 'Kadıköy' },
      items: [
        { name: 'Çay', quantity: 2, unitPrice: 1000, total: 2000, taxRateBp: 1000, discountTotal: 0, treat: false },
        { name: 'İkram kurabiye', quantity: 1, unitPrice: 500, total: 500, taxRateBp: 1000, discountTotal: 0, treat: true },
      ],
      payments: [{ method: 'CASH', amount: 2000 }],
    });
    expect(xml.startsWith('<?xml')).toBe(true);
    expect(xml).toContain('EADISYON');
    expect(xml).toContain('Yılmaz &amp; Kafe');
    expect(xml).toContain('Masa &lt;4&gt;');
    expect(xml).toContain('2026-12-01');
    expect(xml).toContain('12:30:00');
    expect(xml).not.toContain('İkram kurabiye');
    expect(xml).toContain('18.18');
  });
});

describe('itiraz bağlantısı (B15)', () => {
  const prev = process.env.JWT_SECRET;
  beforeAll(() => {
    process.env.JWT_SECRET = 'x'.repeat(40);
  });
  afterAll(() => {
    process.env.JWT_SECRET = prev;
  });
  const acc = '22222222-2222-4222-8222-222222222222';
  const dis = '33333333-3333-4333-8333-333333333333';

  it('imzalı bağlantı doğrulanır; kurcalanan bağlantı reddedilir', () => {
    const t = disputeLinkToken(acc, dis);
    expect(disputeLinkScope(t)).toEqual({ accountId: acc, disputeId: dis });
    expect(() => disputeLinkScope(`${t.slice(0, -1)}${t.endsWith('A') ? 'B' : 'A'}`)).toThrow();
    expect(() => disputeLinkScope(`${acc}.${dis}.yanlis`)).toThrow();
    expect(() => disputeLinkScope('')).toThrow();
  });

  it('e-posta metni tutarları ve bağlantıyı içerir, HTML kaçışlı', () => {
    const m = disputeMail({ businessName: 'A & B', partyName: 'Toptancı', documentNo: 'F1', documentDate: '2026-12-01', invoiceTotal: 120000, amount: 20000, reason: '<eksik>', link: 'https://ornek/itiraz/t' });
    expect(m.subject).toContain('F1');
    expect(m.text).toContain('https://ornek/itiraz/t');
    expect(m.text).toContain('200,00');
    expect(m.html).toContain('&lt;eksik&gt;');
    expect(m.html).not.toContain('<eksik>');
  });
});

describe('k4-muhasebe: fiyat sapmasında birim çevirme', () => {
  const kg = { family: 'MASS', ratio: 1000 };
  const g = { family: 'MASS', ratio: 1 };
  const lt = { family: 'VOLUME', ratio: 1000 };
  it('aynı ailede önceki fiyat şimdiki birime çevrilir', () => {
    // Önceki: gramı 0,25 TL; şimdi kg 250 TL → aynı fiyat.
    expect(comparablePrevious({ unitNet: 25000, unit: 'kg', stock: kg }, { unitNet: 25, unit: 'g', stock: g })).toBe(25000);
    expect(comparablePrevious({ unitNet: 30, unit: 'g', stock: g }, { unitNet: 25000, unit: 'kg', stock: kg })).toBe(25);
  });
  it('farklı aile ya da bağsız farklı birim karşılaştırılmaz', () => {
    expect(comparablePrevious({ unitNet: 100, unit: 'kg', stock: kg }, { unitNet: 100, unit: 'lt', stock: lt })).toBeNull();
    expect(comparablePrevious({ unitNet: 100, unit: 'kg', stock: kg }, { unitNet: 100, unit: 'g', stock: null })).toBeNull();
    expect(comparablePrevious({ unitNet: 100, unit: 'Adet' }, { unitNet: 80, unit: 'adet' })).toBe(80);
  });
});
