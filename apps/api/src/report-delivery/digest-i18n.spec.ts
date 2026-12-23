import { createHash } from 'node:crypto';

import { TRANSLATED_LANGUAGES } from '../i18n/dictionary';
import { type DigestData, digestSheets, renderDigest, salesChartSvg, type SectionKey } from './digest';

/** Rapor e-postası alıcının dilinde; Türkçe çıktı dil eklenmeden önceki çıktıyla bayt bayt aynı. */
const data: DigestData = {
  period: { from: '2026-12-14', to: '2026-12-20' },
  compare: { from: '2026-12-07', to: '2026-12-13', change: { net: 12.5, receipts: -3, avgBasket: null } },
  totals: { net: 123450, gross: 130000, receipts: 12, avgBasket: 10288, discount: 500, cancelledCount: 1, cancelledTotal: 2000, returnCount: 2 },
  branches: [{ branchId: 'b', businessId: 'i', branchName: 'Merkez', businessName: 'Kafe', net: 123450, receipts: 12, change: 12.5 }],
  products: [{ name: 'Latte', quantity: 4, revenue: 32000 }],
  categories: [{ category: 'Kahve', quantity: 4, revenue: 32000 }],
  payments: [{ label: 'Nakit', amount: 123450, share: 100 }],
  hours: [{ hour: 12, net: 100000, receipts: 8 }, { hour: 9, net: 23450, receipts: 4 }],
  days: [{ day: '2026-12-15', net: 5000 }],
  alerts: { limits: 'ikram 2 kat', rows: [], skipped: ['Eşik yok.'] },
  franchise: { day: '2026-12-20', compareDay: '2026-12-13', rows: [{ branch: 'Merkez', net: 1000, receipts: 2, avgBasket: 500, prevNet: 800, change: 25, alerts: [] }] },
  budget: { month: '2026-12', rows: [{ branch: 'Merkez', budget: 100000, actual: 50000, progressPct: 50, expectedPct: 60, forecast: 90000, behind: true }] },
  mobile: [
    {
      business: 'Kafe',
      current: { activeMembers: 10, installs: 2, notificationsSent: 5, openRate: 0.4, inAppOrders: 3, inAppOrderTotal: 4500, ratingAvg: 4.5 },
      previous: { activeMembers: 8, installs: 1, notificationsSent: 4, openRate: null, inAppOrders: 1, inAppOrderTotal: 1000, ratingAvg: null },
    },
  ],
};
const sections: SectionKey[] = ['totals', 'branches', 'products', 'categories', 'payments', 'hours', 'franchise', 'budget', 'mobile', 'chart', 'alerts'];
const input = { name: 'Haftalık özet', sections, scopeLabel: 'Kafe (bütün şubeler)', appName: 'Panel', link: 'https://panel/x', test: true };
const hash = (s: string) => createHash('sha256').update(s).digest('hex');

// Dil eklenmeden önceki çıktının özetleri (aynı veriyle).
const BEFORE = {
  subject: '[Deneme] Haftalık özet · 14.12.2026 – 20.12.2026',
  text: '12a2ad3c8e5985bd8efbf85e0b338527b19fca4ee02570326df0a1fdb530e7aa',
  html: '34adf980fc506a92826ad5dac169244f7820c0d2936171585635acf8f0ca4d39',
  svg: '301c2aaf3565b6cb80952a6e01184013b0add90048fc287d85486f944eee64b7',
  sheets: 'f045747e835411cfbfb47b26ad21f1ec308af47fdfabfdc52c51e14d401dc3c2',
};

describe('rapor e-postası: dil', () => {
  it('Türkçe çıktı (dil verilmeden ve "tr") eskisiyle aynı', () => {
    for (const out of [renderDigest(input, data), renderDigest(input, data, 'tr')]) {
      expect(out.subject).toBe(BEFORE.subject);
      expect(hash(out.text)).toBe(BEFORE.text);
      expect(hash(out.html)).toBe(BEFORE.html);
    }
    expect(hash(salesChartSvg(input.name, data))).toBe(BEFORE.svg);
    expect(hash(salesChartSvg(input.name, data, 'tr'))).toBe(BEFORE.svg);
    expect(hash(JSON.stringify(digestSheets(input, data)))).toBe(BEFORE.sheets);
    expect(hash(JSON.stringify(digestSheets(input, data, 'tr')))).toBe(BEFORE.sheets);
  });

  it.each(TRANSLATED_LANGUAGES)('%s: konu, gövde, grafik ve ek alıcının dilinde; veri çevrilmez', (lang) => {
    const tr = renderDigest(input, data);
    const out = renderDigest(input, data, lang);
    expect(out.subject).not.toBe(tr.subject);
    expect(out.subject).toContain('Haftalık özet');
    expect(out.text.trim()).not.toBe('');
    expect(out.text).not.toBe(tr.text);
    expect(out.text).not.toContain('Bu bir deneme gönderimidir.');
    expect(out.text).not.toContain('Dönem: ');
    expect(out.text).toContain('Kafe (bütün şubeler)');
    expect(out.text).toContain('Latte');
    expect(out.html).not.toContain('Ayrıntıları panelde aç');
    expect(salesChartSvg(input.name, data, lang)).not.toContain('Gün gün net ciro');
    const sheets = digestSheets(input, data, lang);
    expect(sheets[0].name).not.toBe('Özet');
    expect(sheets[0].rows[5]).not.toEqual(['Gösterge', 'Değer', 'Önceki döneme göre (%)']);
  });
});
