import { expect, it } from 'vitest';
import type { Ticket } from '../../../lib/pos';
import { discountServiceMatches, inconsistentService } from './discountService';

function perGuest(count: number, paidTotal = 0): Ticket {
  const amount = count * 1250;
  return { guestCount: count, paidTotal, serviceChargeTotal: amount,
    serviceCharge: { type: 'PER_GUEST', value: 1250, amount, guestCountMissing: false } } as Ticket;
}

it('kişi sayısı ve ödenen tutar indirim sırasında değişmemeli', () => {
  const before = perGuest(2);
  expect(discountServiceMatches(perGuest(2), 4500, before)).toBe(true);
  expect(discountServiceMatches(perGuest(3), 4500, before)).toBe(false);
  expect(discountServiceMatches(perGuest(2, 100), 4500, before)).toBe(false);
  expect(discountServiceMatches(perGuest(0), 4500)).toBe(false);
  expect(discountServiceMatches(perGuest(2), 0, before)).toBe(false);
});

it('yüzdeyi kuruşa yuvarlar, tarife ile servis toplamı uyuşmalıdır', () => {
  const row: Ticket = { ...perGuest(2), serviceChargeTotal: 101,
    serviceCharge: { type: 'PERCENT', value: 1000, amount: 101, guestCountMissing: false } };
  expect(discountServiceMatches(row, 1005)).toBe(true);
  expect(discountServiceMatches(row, 1004)).toBe(false);
  expect(discountServiceMatches({ ...row, serviceChargeTotal: 100 }, 1005)).toBe(false);
  expect(discountServiceMatches({ ...row, serviceChargeRemoved: true }, 1005)).toBe(false);
  expect(discountServiceMatches({ ...row, serviceCharge: null }, 1005)).toBe(false);
});

it('servis kaldırıldıktan sonra eski toplamla tahsilat yapılamaz', () => {
  const fixed: Ticket = { ...perGuest(2), serviceCharge: null, serviceChargeTotal: 0, serviceChargeRemoved: true,
    subtotal: 5000, discountTotal: 500, treatTotal: 1000, promoTotal: 200, total: 3300 };
  expect(inconsistentService(fixed)).toBe(false);
  expect(inconsistentService({ ...fixed, total: 5800 })).toBe(true);
  expect(inconsistentService({ ...fixed, serviceChargeTotal: 2500 })).toBe(true);
});
