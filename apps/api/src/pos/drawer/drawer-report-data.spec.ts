/** X ve Z fişinin verisi: lira işletmede eskisiyle aynıdır, karışık birimde toplanmış tutar basılmaz. */
import { DrawerService } from './drawer.service';
import { defaultBlocks } from '../printing/receipt-blocks';
import { documentToText, renderReceipt } from '../printing/receipt-render';

const at = new Date('2026-12-21T05:00:00Z');
const stats = (extra: object = {}, cards: object[] = []) => ({
  currency: 'TRY', currencies: ['TRY'], openCurrency: 'TRY', currencyTotals: [], paymentCurrencies: ['TRY'], voidCurrencies: [], from: at, to: at, kg: 1.25, open: [{}], receiptTotal: 123456,
  cards: [{ label: 'Toplam ciro', value: 120000 }, { label: 'Açık masa tutarı', value: 4500 }, { label: 'Ürün adedi', value: 12, count: true }, { label: 'İndirim', value: -300 }, ...cards],
  categories: [{ name: 'Kahve', quantity: 3, total: 120000, percent: 100 }], methods: [{ name: 'Nakit', quantity: 2, total: 120000, percent: 100 }],
  payments: [{ kind: 'UNPAID', amount: 700 }], ...extra,
});
const paper = (s: object) => {
  const ctx = { branchName: 'Moda', businessName: 'Kafe', timezone: 'Europe/Istanbul', currency: 'TRY' };
  const data = (DrawerService.prototype as any).reportData(ctx, s, 'Z · Kasa kapanışı', [{ label: 'ÖKC', value: 'Z bekliyor' }, { label: 'Nakit', value: '45,00 TL' }]);
  return documentToText(renderReceipt('REPORT', defaultBlocks('REPORT'), { ...data, printedAt: at.toISOString() }, 42));
};

it('lira fişi para birimi kuralından öncekiyle aynıdır', () => {
  expect(paper(stats())).toMatchSnapshot();
});

it('avro fişi birimi yazar, açık masa işletmenin birimindedir', () => {
  const out = paper(stats({ currency: 'EUR', currencies: ['EUR'], paymentCurrencies: ['EUR'] }));
  expect(out).toMatch(/^Toplam ciro +1\.200,00 EUR$/m);
  expect(out).toMatch(/^Açık masa tutarı +45,00 TL$/m);
  expect(out).toContain('Ödeme türleri (EUR)');
  expect(paper(stats({ currency: 'EUR', currencies: ['EUR'], openCurrency: 'EUR', paymentCurrencies: ['EUR'] }))).not.toMatch(/\bTL\b/);
});

it('karışık birimde toplanmış tutar basılmaz', () => {
  const out = paper(stats({ currency: null, currencies: ['EUR', 'TRY'], currencyTotals: [{ currency: 'EUR', total: 20000 }, { currency: 'TRY', total: 100000 }] }));
  for (const line of [/^Toplam ciro \(EUR\) +200,00 EUR$/m, /^Toplam ciro \(TL\) +1\.000,00 TL$/m, /^Ürün adedi +12$/m, /^Kahve +3 adet$/m, /^Nakit +2 adet$/m]) expect(out).toMatch(line);
  for (const amount of ['1.200,00', '1.234,56', '-3,00', '7,00']) expect(out).not.toContain(amount);
});

describe('ödeme ve iptalin birimi cironunkinden farklı olabilir', () => {
  const cards = [{ label: 'İptal ve iade tutarı', value: 5000 }, { label: 'Ödeme tutarı', value: 88800 }];

  it('ödemeler tek ama başka birimdeyse kendi birimiyle yazılır', () => {
    const out = paper(stats({ paymentCurrencies: ['EUR'], voidCurrencies: ['USD'] }, cards));
    for (const line of [/^Toplam ciro +1\.200,00 TL$/m, /^Kategorilere göre ürünler \(TL\)$/m, /^Ödeme türleri \(EUR\)$/m, /^Ödeme tutarı +888,00 EUR$/m,
      /^Ödenmez +7,00 EUR$/m, /^İptal ve iade tutarı +50,00 USD$/m]) expect(out).toMatch(line);
    expect(out).not.toContain('toplanmaz');
  });

  it('ödemeler karışıksa yalnız adet basılır, ciro kendi birimiyle kalır', () => {
    const out = paper(stats({ paymentCurrencies: ['EUR', 'TRY'] }, cards));
    for (const line of [/^Toplam ciro +1\.200,00 TL$/m, /^Nakit +2 adet$/m, /^İptal ve iade tutarı +50,00 TL$/m]) expect(out).toMatch(line);
    expect(out).toContain('Birden çok para birimi var');
    for (const text of ['888,00', '7,00', 'Ödeme türleri (']) expect(out).not.toContain(text);
  });

  it('iptal ve iade karışıksa tutarı basılmaz, not yazılır', () => {
    const out = paper(stats({ voidCurrencies: ['EUR', 'TRY'] }, cards));
    expect(out).not.toContain('İptal ve iade tutarı');
    expect(out).toContain('Birden çok para birimi var');
    expect(out).toMatch(/^Ödeme tutarı +888,00 TL$/m);
  });
});
