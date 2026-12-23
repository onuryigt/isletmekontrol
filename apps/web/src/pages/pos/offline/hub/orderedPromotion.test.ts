import { expect, it } from 'vitest';
import { evaluateAutomatic } from '../../automaticPricing';
import { autoPromo } from './fiyatOrnekleri';
import { items, rulesOf, serverTicket } from './sunucuModeli';

const before = '2026-12-21T15:29:59.000Z';
const start = '2026-12-21T15:30:00.000Z';
const after = '2026-12-21T15:40:00.000Z';
function price(orderedAt: string | null, createdAt?: string, promoAt = start) {
  const row = { id: 'a', menuItemId: 'cay', quantity: 1, total: 10000, orderedAt, createdAt };
  return evaluateAutomatic(serverTicket([]), [row], items, rulesOf([autoPromo({ createdAt: promoAt })]), after);
}

it('kampanyadan önce alınan sipariş geç kaydedilince geriye dönük indirim almaz', () => {
  const result = price(before, after);
  expect(result.valid).toBe(true);
  expect(result.result?.lines.size).toBe(0);
});
it('kampanya başlangıcında verilen sipariş indirim alır', () => {
  expect(price(start, after).result?.lines.get('a')?.amount).toBe(1000);
});
it('eski satırda sipariş zamanı yoksa kayıt zamanına bakar', () => {
  expect(price(null, before).result?.lines.size).toBe(0);
});
it('bozuk sipariş saatinde indirim tahmin edilmez', () => {
  expect(price('bozuk', after).valid).toBe(false);
});
it('bozuk kampanya oluşturma zamanında indirim tahmin edilmez', () => {
  expect(price(after, after, 'bozuk').valid).toBe(false);
});
