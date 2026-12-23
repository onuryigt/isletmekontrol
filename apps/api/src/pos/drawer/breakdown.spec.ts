/** Ödeme dökümü: brüt ve başarılı iade ayrı durur, bahşiş girmez, farklı birimler toplanmaz. */
import { paymentBreakdown } from './breakdown';

const pay = (kind: string, name: string, amount: number, extra: object = {}) => ({ kind, name, amount, tip: 0, currency: 'TRY' as string | null, ...extra });
const back = (kind: string, name: string, amount: number, extra: object = {}) => ({ kind, name, amount, status: 'SUCCESS', currency: 'TRY' as string | null, ...extra });
const row = (kind: string, name: string, gross: number, refunded: number) => ({ kind, name, gross, refunded });

it('her ödeme türü ayrı satırdır, iade kendi türünde görünür ve bahşiş sayılmaz', () => {
  expect(paymentBreakdown([pay('CASH', 'Nakit', 1000), pay('CARD', 'Kart', 5000, { tip: 300 }), pay('MEAL_CARD', 'Multinet', 700),
    pay('MEAL_CARD', 'Edenred', 200), pay('ACCOUNT', 'Cari', 400), pay('CASH', 'Nakit', 500)],
  [back('CARD', 'Kart', 2000), back('MEAL_CARD', 'Multinet', 100)], 'TRY')).toEqual({ currency: 'TRY', rows: [
    row('CASH', 'Nakit', 1500, 0), row('CARD', 'Kart', 5000, 2000), row('MEAL_CARD', 'Multinet', 700, 100),
    row('MEAL_CARD', 'Edenred', 200, 0), row('ACCOUNT', 'Cari', 400, 0)] });
});

it('bekleyen ve geçmeyen iade düşülmez, tahsil edilmeyen türler döküme girmez', () => {
  const out = paymentBreakdown([pay('CARD', 'Kart', 5000), pay('UNPAID', 'Ödenmez', 900), pay('STAFF_POINTS', 'Puan', 80), pay('LOYALTY', 'Sadakat', 70)],
    [back('CARD', 'Kart', 1000, { status: 'PENDING' }), back('CARD', 'Kart', 1000, { status: 'FAILED' }), back('LOYALTY', 'Sadakat', 70)], 'TRY');
  expect(out).toEqual({ currency: 'TRY', rows: [row('CARD', 'Kart', 5000, 0)] });
});

it('ödemesi başka dönemde kalan iade eksi satırdır', () => {
  expect(paymentBreakdown([], [back('CASH', 'Nakit', 600)], 'TRY')).toEqual({ currency: 'TRY', rows: [row('CASH', 'Nakit', 0, 600)] });
});

it('birim ödemeden okunur, boşsa işletmenin birimidir', () => {
  expect(paymentBreakdown([pay('CARD', 'Kart', 5, { currency: 'EUR' })], [back('CARD', 'Kart', 5, { currency: 'EUR' })], 'TRY')?.currency).toBe('EUR');
  expect(paymentBreakdown([pay('CARD', 'Kart', 5, { currency: null })], [], 'EUR')?.currency).toBe('EUR');
  expect(paymentBreakdown([], [], 'EUR')).toEqual({ currency: 'EUR', rows: [] });
});

it('birim karışıksa ya da iadenin birimi bilinmiyorsa döküm verilmez', () => {
  expect(paymentBreakdown([pay('CARD', 'Kart', 5), pay('CARD', 'Kart', 5, { currency: 'EUR' })], [], 'TRY')).toBeNull();
  expect(paymentBreakdown([pay('CARD', 'Kart', 5)], [back('CARD', 'Kart', 5, { currency: 'EUR' })], 'TRY')).toBeNull();
  expect(paymentBreakdown([pay('CARD', 'Kart', 5)], [back('CARD', 'Kart', 5, { currency: null })], 'TRY')).toBeNull();
  expect(paymentBreakdown([pay('CARD', 'Kart', 5)], [], 'TRY', true)).toBeNull();
});
