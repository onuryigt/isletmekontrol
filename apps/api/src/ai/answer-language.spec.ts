import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { lookup, TRANSLATED_LANGUAGES } from '../i18n/dictionary';
import { runWithRequestLanguage } from '../i18n/language';
import { groupName } from '../sales/report-screen';
import { pctText } from './answer-format';
import { type BranchSales, money, revenueAnswer } from './business-day';
import { turkishQuestion, TOOL_CATALOG } from './catalog';
import { monthText, type Period, periodLabel, rangeText } from './period';
import { hoursText, inline } from './say';

const as = <T>(lang: string, fn: () => T) => runWithRequestLanguage({ headers: { 'accept-language': lang } } as never, undefined, fn);
const row = (over: Partial<BranchSales>): BranchSales => ({ branch: 'Kafe · Merkez', day: '2026-12-30', currency: 'TRY', receipts: 3, returns: 0, net: 123_450, last_week: 100_000, last_count: 2, ...over });
const period = (label: string, from = '2026-03-01'): Period => ({ label, from, to: from, running: false, previous: { from, to: from } });

describe('hazır yanıtların dili', () => {
  it('yanıtlarda geçen her metnin altı dilde çevirisi var', () => {
    const missing: string[] = [];
    for (const file of ['say', 'tools', 'preset-answers', 'report-answers', 'business-brief', 'business-day', 'period']) {
      const code = readFileSync(join(__dirname, `${file}.ts`), 'utf8');
      const keys = [...code.matchAll(/\bsay\('((?:\\.|[^'\\])*)'/g)].map((m) => m[1].replace(/\\(.)/g, '$1'));
      expect(keys.length).toBeGreaterThan(0);
      for (const key of keys) for (const lang of TRANSLATED_LANGUAGES) if (!lookup(lang, key)) missing.push(`${lang}: ${key}`);
    }
    expect(missing).toEqual([]);
  });

  it('istek yokken ve Türkçede yazım aynı kalır', () => {
    const tr = revenueAnswer([row({})]);
    expect(tr.text).toBe('Net ciro 1.234,50 TL, 3 satış fişi. Geçen haftanın aynı saatine göre 234,50 TL daha yüksek (+23,5%); o zaman 1.000,00 TL.');
    expect(as('tr', () => revenueAnswer([row({})]))).toEqual(tr);
    expect([pctText(12.5), hoursText(200), rangeText({ from: '2026-12-01', to: '2026-12-02' })]).toEqual(['%12,5', '3 saat 20 dk', '1 Aralık 2026 – 2 Aralık 2026']);
  });

  it('metin, tablo başlığı, sayı ve tarih seçilen dilde yazılır', () => {
    const en = as('en', () => revenueAnswer([row({})]));
    expect(en.text).toBe('Net revenue 1,234.50 TL, 3 sales receipts. Compared with the same time last week: 234.50 TL higher (+23.5%); it was 1,000.00 TL then.');
    expect(en.table?.columns).toEqual(['Branch', 'Business day', 'Net revenue', 'Receipt', 'Same time last week']);
    expect(en.sources[0].label).toBe('Branch revenue report');
    expect(as('de', () => [money(123_450, 'EUR'), pctText(12.5), hoursText(200), rangeText({ from: '2026-12-01', to: '2026-12-01' })])).toEqual(['1.234,50 EUR', '12,5%', '3 Std. 20 Min.', '1. Dezember 2026']);
  });

  it('dönem adı çevrilir, saklanan etiket Türkçe kalır', () => {
    const p = period('Mart 2026');
    expect(as('en', () => ['Geçen hafta', 'Son 7 gün', 'Son 6 ay'].map((l) => periodLabel(period(l))))).toEqual(['Last week', 'Last 7 days', 'Last 6 months']);
    expect(as('en', () => periodLabel(p))).toBe('March 2026');
    expect([p.label, periodLabel(p), periodLabel(period('Son 7 gün'))]).toEqual(['Mart 2026', 'Mart 2026', 'Son 7 gün']);
  });

  it('hazır sorunun çevirisi rapora Türkçesiyle gider, elle yazılan metin değişmez', () => {
    for (const tool of TOOL_CATALOG.filter((q) => !q.input)) for (const lang of TRANSLATED_LANGUAGES) expect(turkishQuestion(tool, lookup(lang, tool.question) ?? '')).toBe(tool.question);
    expect(turkishQuestion(TOOL_CATALOG[0], 'Kadıköy geçen ay ciro')).toBe('Kadıköy geçen ay ciro');
  });

  it('raporun grup adları çevrilir, kayıttaki ad aynen kalır', () => {
    expect(['Yaş bandı', 'Kadın (gizli)', 'Bütün gruplar (gizli)', 'Bar ekibi'].map((x) => groupName('en', x))).toEqual(['Age group', 'Women (Hidden)', 'All groups (Hidden)', 'Bar ekibi']);
    expect(groupName('tr', 'Kadın (gizli)')).toBe('Kadın (gizli)');
  });

  it('ay adı soranın dilinde', () => {
    const at = (lang: string) => runWithRequestLanguage({ headers: { 'accept-language': lang } } as never, undefined, () => ['Temmuz 2026', 'Hafta 3'].map(monthText));
    expect(at('en')).toEqual(['July 2026', 'Hafta 3']);
    expect(at('de')[0]).toBe('Juli 2026');
    expect(at('tr')[0]).toBe('Temmuz 2026');
  });

  it('cümle içindeki ad Almancada büyük harfle kalır', () => {
    expect([as('de', () => inline('Rabatt')), as('en', () => inline('Discount')), inline('İptal')]).toEqual(['Rabatt', 'discount', 'iptal']);
  });
});
