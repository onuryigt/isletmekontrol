import { describe, expect, it } from 'vitest';
import type { Ticket } from '../../../lib/pos';
import { payableLines, forgotten, recall, remember, selectedDue, take, type Taken } from './itemSplit';
import { lineUnpaid } from './paymentModel';

const line = (id: string, quantity: number, displayTotal: number, extra = {}) => ({ id, name: id, quantity, displayTotal, total: displayTotal, ...extra });
const ticket = (lines: object[], total: number, paid = 0) =>
  ({ id: 't1', total, paidTotal: paid, remaining: total - paid, lines, payments: [] }) as unknown as Ticket;
const sel = (o: Record<string, number>) => new Map(Object.entries(o));
const none: Taken = new Map();

describe('ürüne göre nakit bölme', () => {
  it('adisyon indirimi herkese kendi payı kadar düşer, paylar toplamı kuruşu kuruşuna tutar', () => {
    const t = ticket([line('a', 3, 1000), line('b', 1, 333), line('c', 1, 777)], 1899);
    let taken = none;
    let left = 1899;
    const dues: number[] = [];
    for (const s of [sel({ a: 1 }), sel({ a: 1, b: 1 }), sel({ a: 1 }), sel({ c: 1 })]) {
      const lines = payableLines(t, taken);
      dues.push(selectedDue(lines, s, left));
      left -= dues[dues.length - 1];
      taken = take(taken, lines, s);
    }
    expect(dues).toEqual([300, 600, 300, 699]);
    expect(left).toBe(0);
    expect(payableLines(t, taken).every(l => lineUnpaid(l).paid)).toBe(true);
  });

  it('ikram satır seçilecekler arasında görünmez', () => {
    const t = ticket([line('a', 1, 500), line('b', 1, 900, { treat: { reason: null } })], 500);
    const lines = payableLines(t, none);
    expect(lines.map(l => l.id)).toEqual(['a']);
    expect(selectedDue(lines, sel({ a: 1 }), 500)).toBe(500);
  });

  it('önceden alınmış ürünsüz ödeme varsa kalan aşılmaz; hiçbir şey seçilmediyse sıfırdır', () => {
    const t = ticket([line('a', 1, 500), line('b', 1, 500)], 1000, 300);
    expect(selectedDue(payableLines(t, none), sel({ a: 1 }), 400)).toBe(400);
    expect(selectedDue(payableLines(t, none), new Map(), 400)).toBe(0);
    const later = payableLines(t, take(none, payableLines(t, none), sel({ a: 1 })));
    expect(selectedDue(later, sel({ b: 1 }), 200)).toBe(200);
  });

  it('bağlıyken ürün seçilerek ödenen adet yeniden seçilmez', () => {
    const t = ticket([line('a', 3, 900, { paidQuantity: 2, paidAmount: 600 })], 900, 600);
    expect(lineUnpaid(payableLines(t, none)[0])).toMatchObject({ quantity: 1, net: 300 });
  });

  it('pencere kapanıp açılınca ödenen ürünler hatırlanır; araya başka ödeme girerse unutulur', () => {
    const lines = [line('a', 2, 1000), line('b', 1, 500)];
    const paid: Taken = new Map([['a', { quantity: 1, amount: 500 }]]);
    remember(ticket(lines, 1500, 500), paid);
    expect(recall(ticket(lines, 1500, 500))).toEqual(paid);
    // Sonradan eklenen ürün ödenmişi bozmaz.
    expect(recall(ticket([...lines, line('c', 1, 200)], 1700, 500))).toEqual(paid);
    expect(recall(ticket(lines, 1500, 700)).size).toBe(0);
    expect(recall(ticket([lines[1]], 500, 500)).size).toBe(0);
    expect(recall(null).size).toBe(0);
  });

  it('araya kısa bağlantı girip geçici satırlar sunucu kimliği alınca ödenen ürünler korunur; birleşen satırlar toplanır', () => {
    const paid: Taken = new Map([['tmp:1', { quantity: 1, amount: 500 }], ['tmp:2', { quantity: 1, amount: 500 }]]);
    remember(ticket([line('tmp:1', 1, 500), line('tmp:2', 1, 500)], 1000, 1000), paid);
    const real = ticket([line('a', 3, 1500)], 1500, 1000);
    expect(recall(real, () => 'a')).toEqual(new Map([['a', { quantity: 2, amount: 1000 }]]));
    expect(forgotten(real, () => 'a')).toBe(false);
    expect(recall(real).size).toBe(0);
    expect(forgotten(real)).toBe(true);
    expect(forgotten(ticket([], 0, 0))).toBe(true);
    expect(forgotten(null)).toBe(false);
  });
});
