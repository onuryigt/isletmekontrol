import type { Lang } from '../i18n/language';
import { DEVIATION_RULES, DeviationCounts, deviationOf } from './staff-deviation';

const c = (o: Partial<DeviationCounts> = {}): DeviationCounts => ({ sales: 0, cancelled: 0, returns: 0, discounted: 0, discount: 0, net: 0, ...o });
/** Şube geçmişi: %2 iptal, %1 iade, %5 indirim. */
const branch = c({ sales: 980, cancelled: 20, returns: 10, discounted: 100, discount: 5_000, net: 95_000 });
const own = c({ sales: 98, cancelled: 2, returns: 1, discounted: 10, discount: 500, net: 9_500 });

describe('kişinin geçmişine göre sapma', () => {
  it('iki geçmişin de belirgin üstündeki oran sapmadır; nedeni sayılarla yazılır', () => {
    const r = deviationOf(c({ sales: 45, cancelled: 5, net: 9_500, discount: 500, discounted: 5 }), own, branch);
    expect(r).toMatchObject({ status: 'DEVIATES', score: 100, insufficient: [] });
    expect(r.reasons).toEqual(['İptal oranı %10 (5/50 fiş); kendi geçmişi %2, şube geçmişi %2.']);
    expect(r.metrics.map((m) => [m.metric, m.deviates])).toEqual([['CANCEL', true], ['RETURN', false], ['DISCOUNT', false]]);
  });

  it('yalnız kendi geçmişinin ya da yalnız şubenin üstündeki oran sapma değildir', () => {
    const now = c({ sales: 45, cancelled: 5 });
    expect(deviationOf(now, c({ sales: 90, cancelled: 10 }), branch).status).toBe('NORMAL');
    expect(deviationOf(now, own, c({ sales: 900, cancelled: 100 })).status).toBe('NORMAL');
  });

  it('indirim tutara, iade tamamlanan satışa oranlanır; en yüksek sapma başta yazılır', () => {
    const r = deviationOf(c({ sales: 50, returns: 5, discounted: 20, discount: 1_100, net: 8_900 }), own, branch);
    expect(r.reasons).toEqual([
      'İade oranı %10 (5/50 fiş); kendi geçmişi %1, şube geçmişi %1.',
      'İndirim oranı %11 (20/50 fiş); kendi geçmişi %5, şube geçmişi %5.',
    ]);
    expect(r.score).toBe(100);
    expect(r.metrics[2]).toMatchObject({ rate: 11, ownRate: 5, branchRate: 5, score: 60 });
  });

  it('az olay ya da küçük fark, kat yüksek olsa da sapma sayılmaz', () => {
    const few = deviationOf(c({ sales: 18, cancelled: 2 }), c({ sales: 100 }), c({ sales: 1_000 }));
    expect(few).toMatchObject({ status: 'NORMAL', score: 49 });
    const small = deviationOf(c({ sales: 985, cancelled: 15 }), c({ sales: 1_000 }), c({ sales: 5_000 }));
    expect(small.status).toBe('NORMAL');
  });

  it('az veride puan yoktur, neden döner; oran yine görünür', () => {
    const r = deviationOf(c({ sales: 10, cancelled: 9 }), c({ sales: 49 }), c({ sales: 99 }));
    expect(r).toMatchObject({ status: 'INSUFFICIENT', score: null, reasons: [] });
    expect(r.insufficient.map((x) => [x.code, x.have, x.need])).toEqual([
      ['FEW_RECEIPTS', 19, DEVIATION_RULES.minReceipts], ['FEW_OWN_HISTORY', 49, DEVIATION_RULES.minOwnHistory], ['FEW_BRANCH_HISTORY', 99, DEVIATION_RULES.minBranchHistory],
    ]);
    expect(r.insufficient[0].text).toBe('Seçilen dönemde 19 fişi var; puan için en az 20 fiş gerekir.');
    expect(r.metrics.every((m) => m.score === null && !m.deviates)).toBe(true);
    expect(r.metrics[0].rate).toBe(47.4);
    expect(deviationOf(c({ sales: 20 }), c({ sales: 50 }), c({ sales: 100 })).status).toBe('NORMAL');
  });

  it('şubede iki para birimi varsa indirim oranı karşılaştırılmaz, sayıya dayanan oranlar karşılaştırılır', () => {
    const r = deviationOf(c({ sales: 45, cancelled: 5, discounted: 40, discount: 9_000, net: 1_000 }), own, branch, 'tr', true);
    expect(r.metrics[2]).toMatchObject({ score: null, ownRate: null, branchRate: null, deviates: false });
    expect(r.reasons).toHaveLength(1);
  });

  it.each(['en', 'de', 'fr', 'es', 'ru', 'ar'] as Lang[])('%s: neden ve az veri açıklaması çevrilmiş, sayılar yerinde', (lang) => {
    const [reason] = deviationOf(c({ sales: 45, cancelled: 5 }), own, branch, lang).reasons;
    expect(reason).toContain('5/50');
    expect(reason).not.toMatch(/geçmişi|oranı/);
    for (const x of deviationOf(c(), c(), c(), lang).insufficient) {
      expect(x.text).toContain(String(x.need));
      expect(x.text).not.toMatch(/fiş|puan/);
    }
  });
});
