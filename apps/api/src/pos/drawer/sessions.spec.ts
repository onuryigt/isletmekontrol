import { lateSum, lateView, oneUnit, outsideTotals, share, type MoneyRows } from './sessions';

const pay = (kind: string, amount: number, currency: string | null = null, tip = 0) => ({ kind, amount, tip, currency }) as MoneyRows['payments'][number];
const refund = (kind: string, amount: number, currency: string | null = null, status = 'SUCCESS') => ({ kind, amount, currency, status });
const rows = (payments: MoneyRows['payments'], refunds: MoneyRows['refunds'] = [], collections: MoneyRows['collections'] = []): MoneyRows => ({ payments, refunds, collections });

describe('Kasa ve gün tutarlarının birimi', () => {
  it('kasaya girmeyen para işletme biriminde tek tutar, karışık birimde ayrı ayrıdır', () => {
    const own = rows([pay('CARD', 1000, 'TRY', 50), pay('MOBILE', 300), pay('MEAL_CARD', 900)], [refund('CARD', 200), refund('CARD', 700, null, 'PENDING')], [{ method: 'CARD', amount: 40 }]);
    expect(outsideTotals(own, 'TRY')).toEqual({ card: 890, mobile: 300, currencyTotals: [] });
    expect(outsideTotals(rows([pay('CARD', 1000, 'EUR')]), 'TRY')).toEqual({ card: 1000, mobile: 0, currencyTotals: [{ currency: 'EUR', card: 1000, mobile: 0 }] });
    // Cari tahsilat işletmenin birimindedir.
    expect(outsideTotals(rows([pay('CARD', 1000, 'EUR')], [refund('MOBILE', 100, 'EUR')], [{ method: 'CARD', amount: 40 }]), 'TRY'))
      .toEqual({ card: null, mobile: null, currencyTotals: [{ currency: 'EUR', card: 1000, mobile: -100 }, { currency: 'TRY', card: 40, mobile: 0 }] });
    // Kart ve mobil olmayan satırın birimi bu iki tutarı bölmez.
    expect(outsideTotals(rows([pay('MEAL_CARD', 500, 'EUR'), pay('CARD', 10)]), 'TRY')).toEqual({ card: 10, mobile: 0, currencyTotals: [] });
  });

  it('geç iadeler birim birim toplanır, sayımlar birleşince de karışmaz', () => {
    expect(lateView([], 'TRY')).toEqual({});
    const own = lateView([{ amount: 100, currency: null }, { amount: 50, currency: 'TRY' }], 'TRY').lateRefunds!;
    expect(own).toEqual({ count: 2, amount: 150, currencyTotals: [] });
    const euro = lateView([{ amount: 70, currency: 'EUR' }], 'TRY').lateRefunds!;
    expect(euro).toEqual({ count: 1, amount: 70, currencyTotals: [{ currency: 'EUR', total: 70 }] });
    const both = { count: 3, amount: null, currencyTotals: [{ currency: 'EUR', total: 70 }, { currency: 'TRY', total: 150 }] };
    expect(lateView([{ amount: 100, currency: null }, { amount: 50, currency: 'TRY' }, { amount: 70, currency: 'EUR' }], 'TRY')).toEqual({ lateRefunds: both });
    expect(lateSum([own, euro], 'TRY')).toEqual({ lateRefunds: both });
    expect(lateSum([both, own], 'TRY').lateRefunds).toEqual({ count: 5, amount: null, currencyTotals: [{ currency: 'EUR', total: 70 }, { currency: 'TRY', total: 300 }] });
    expect(lateSum([], 'TRY')).toEqual({});
  });

  it('puanla ödeme gibi puanla dönen iade de paya girmez', () => {
    const out = share({ payments: [pay('CASH', 280), pay('LOYALTY', 120)], refunds: [{ kind: 'CASH', amount: 70, status: 'SUCCESS', currency: null }, { kind: 'LOYALTY', amount: 30, status: 'SUCCESS', currency: null }] }, 'TRY');
    expect(out).toMatchObject({ total: 210, cash: 210, other: 0, refund: 70 });
  });

  it('gün farkı yalnız bütün paylar ve fişler aynı birimdeyse hesaplanır', () => {
    const of = (...payments: MoneyRows['payments']) => share(rows(payments), 'TRY');
    const lira = of(pay('CARD', 10)), euro = of(pay('CARD', 10, 'EUR')), empty = of(), mixed = of(pay('CARD', 10), pay('CARD', 10, 'EUR'));
    expect(euro).toMatchObject({ total: 10, card: 10, currencyTotals: [{ currency: 'EUR', total: 10 }] });
    expect(oneUnit([lira, empty], ['TRY'], 'TRY')).toBe(true);
    expect(oneUnit([euro, empty], ['EUR'], 'TRY')).toBe(true);
    expect(oneUnit([lira, euro], [], 'TRY')).toBe(false);
    expect(oneUnit([euro], ['TRY'], 'TRY')).toBe(false);
    expect(oneUnit([mixed], [], 'TRY')).toBe(false);
  });
});
