import { describe, expect, it } from 'vitest';
import type { Ticket } from '../../../lib/pos';
import { matchesClosedTicket } from './closedTicketCheck';

const paid = {
  id: 'r1', number: 1, status: 'PAID', version: 4, closedAt: '2026-12-08T12:00:00Z',
  total: 3200, paidTotal: 3200, refundableTotal: 3200,
  payments: [{ id: 'p', kind: 'CARD', amount: 3200, cardLast4: '1234' }],
  lines: [{ id: 'l', quantity: 2, total: 3200, netAfterDiscounts: 3200 }],
} as Ticket;

describe('Kapanmış adisyonu yeniden açma ve iade kontrolü', () => {
  it('yalnız sürüm ilerlediyse aynı ödemeyi tanır', () => {
    expect(matchesClosedTicket(paid, { ...paid, version: 5 })).toBe(true);
  });
  it.each([
    ['adet', { quantity: 1 }],
    ['ürün tutarı', { amount: 2900 }],
    ['servis payı', { service: 150 }],
  ] as const)('toplam aynı olsa da iade kaleminde %s değişirse önceki onay geçmez', (_, delta) => {
    const refundable = { quantity: 2, amount: 3000, service: 200 };
    const line = { ...paid.lines[0], refundable };
    const ticket = { ...paid, lines: [line] };
    expect(matchesClosedTicket(ticket, { ...ticket, version: 5, lines: [
      { ...line, refundable: { ...refundable, ...delta } },
    ] })).toBe(false);
  });
  it.each<[string, Partial<Ticket>]>([
    ['para birimi', { currency: 'EUR' }],
    ['iade edilecek servis', { refundableService: 180 }],
    ['servis ücreti', { serviceChargeTotal: 200 }],
    ['başka adisyon', { id: 'r2' }],
    ['geride kalmış yanıt', { version: 3 }],
    ['tekrar açılan adisyon', { status: 'OPEN' }],
    ['tekrar kapatılan adisyon', { reopenCount: 1 }],
    ['farklı kart', { payments: [{ ...paid.payments[0], cardLast4: '4567' }] }],
    ['değişen miktar', { lines: [{ ...paid.lines[0], quantity: 3 }] }],
    ['değişen indirim', { lines: [{ ...paid.lines[0], netAfterDiscounts: 3000 }] }],
  ])('%s için önceki onay kullanılamaz', (_, delta) => {
    expect(matchesClosedTicket(paid, { ...paid, ...delta })).toBe(false);
  });
});
