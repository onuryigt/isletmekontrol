import { ticketDiscountMatches } from './ticketDiscountCheck';
import { expect, it } from 'vitest';
import type { Ticket } from '../../../lib/pos';
import { discountServiceMatches, inconsistentService, serviceChangeMatches } from './discountService';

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

it('kişi sayısı atlanmışsa aynı sıfır servisle indirime ve tekrarına izin verir, servis eklemez', () => {
  const charge = { type: 'PER_GUEST', value: 1250, amount: 0, guestCountMissing: true } as const;
  const before = { ...perGuest(0), guestCount: null, needsGuestCount: true, serviceCharge: charge,
    total: 15000, lines: [{ total: 15000 }] } as Ticket;
  const offer = { id: 'd', name: 'Öğlen', type: 'PERCENT', value: 1000, scope: 'TICKET' } as const;
  const after = { ...before, discount: { ...offer, amount: 1500, reason: null, byName: null }, total: 13500 };
  expect(ticketDiscountMatches(after, offer, before)).toBe(true);
  expect(ticketDiscountMatches(after, offer)).toBe(true);
  expect(serviceChangeMatches(before, before, false)).toBe(false);
  for (const invalid of [{ needsGuestCount: false }, { serviceChargeTotal: 1 }, { guestCount: 1 },
    { serviceChargeRemoved: true }, { serviceCharge: { ...charge, value: 999 } },
    { serviceCharge: { ...charge, amount: 1 } }, { serviceCharge: { ...charge, guestCountMissing: false } }]) {
    expect(ticketDiscountMatches(after, offer, { ...before, ...invalid })).toBe(false);
    expect(ticketDiscountMatches({ ...after, ...invalid }, offer, before)).toBe(false);
  }
});

it('eski kasada yalnız servis toplamı varsa tarifeyi zorunlu tutmaz, tam dökümde bakiyeyi denetler', () => {
  const old = { ...perGuest(1), serviceCharge: undefined, subtotal: 5000, total: 5750 };
  expect(inconsistentService(old)).toBe(false);
  const full = { ...old, discountTotal: 500, treatTotal: 0, promoTotal: 0 };
  expect(inconsistentService(full)).toBe(false);
  expect(inconsistentService({ ...full, total: 6250 })).toBe(true);
  expect(inconsistentService({ ...full, serviceCharge: null })).toBe(true);
  expect(inconsistentService({ ...full, serviceChargeRemoved: true })).toBe(true);
});

it('tam dökümde sıfır servisi matrah, yuvarlama ve kişi sayısına göre doğrular', () => {
  const tiny = { ...perGuest(2), subtotal: 1, discountTotal: 0, treatTotal: 0, promoTotal: 0,
    total: 1, lines: [{ total: 1 }], serviceChargeTotal: 0,
    serviceCharge: { type: 'PERCENT', value: 1000, amount: 0, guestCountMissing: false } } as Ticket;
  expect(inconsistentService(tiny)).toBe(false);
  const normal: Ticket = { ...tiny, total: 5000, subtotal: 5000, lines: [{ ...tiny.lines[0], total: 5000 }] };
  for (const type of ['PERCENT', 'FIXED', 'PER_GUEST'] as const) {
    const sale = { ...normal, serviceCharge: { ...tiny.serviceCharge!, type } };
    expect(inconsistentService(sale)).toBe(true);
    expect(inconsistentService({ ...sale, treatTotal: 5000, total: 0 })).toBe(false);
    expect(inconsistentService({ ...sale, lines: [{ ...tiny.lines[0], kind: 'FEE', total: 5000 }] })).toBe(false);
  }
  expect(inconsistentService({ ...normal, needsGuestCount: true, guestCount: null,
    serviceCharge: { type: 'PER_GUEST', value: 1000, amount: 0, guestCountMissing: true } })).toBe(false);
});
