import { localTaxes, toLocalLines } from '../localPrint';
import { expect, it } from 'vitest';
import { evaluateAutomatic } from '../../automaticPricing';
import { autoPromo } from './fiyatOrnekleri';
import { items, rulesOf, serverTicket, serverPrice, serverTaxes, tills } from './sunucuModeli';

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

it.each([[before, 11800], [start, 10800]] as const)('eşitleme sonrasında iki kasada ve fiş vergisinde sipariş saati geçerli %s', (orderedAt, total) => {
  const toast = { id: 't', item: 'tost', unit: 10000, qty: 1, tax: 1000, at: orderedAt };
  const tea = { id: 'c', item: 'cay', unit: 2000, qty: 1, tax: 1000, at: after };
  const rules = [autoPromo({ createdAt: start })];
  const original = serverTicket([toast], {}, rules);
  original.lines[0] = { ...original.lines[0], orderedAt, createdAt: after };
  const result = tills(original, [{ cmd: { type: 'ADD_ITEM', menuItemId: 'cay', quantity: 1 }, at: after }], rulesOf(rules));
  const server = serverPrice([toast, tea], {}, rules);
  expect(server.price.total).toBe(total);
  expect(result.hub.ticket.net).toBe(total);
  for (const [name, view] of Object.entries({ own: result.own, second: result.second, secondOwn: result.secondOwn })) {
    expect(view.localPriceIssue, name).toBeUndefined();
    expect(view.total, name).toBe(total);
    expect(localTaxes(view, toLocalLines(view.lines)), name).toEqual(serverTaxes(server));
  }
});

it.each([['EUR', '€'], ['USD', '$'], ['TRY', '₺']])('kesintide indirim açıklaması kasanın biriminde kalır %s', (currency, symbol) => {
  const defs = [autoPromo({ createdAt: start })];
  const row = { id: 'a', menuItemId: 'cay', quantity: 1, total: 10000, orderedAt: after };
  const rules = { ...rulesOf(defs), currency, offline: true };
  const local = evaluateAutomatic(serverTicket([]), [row], items, rules, after);
  expect(local.result?.notes[0]?.text).toContain('10,00 ' + symbol);
  const server = serverPrice([{ id: 'a', item: 'cay', qty: 1, tax: 1000, unit: 10000, at: after }], { currency }, defs);
  expect(local.result?.notes[0]?.text).toBe(server.promo.notes[0]?.text);
  expect(local.result?.notes[0]?.amount).toBe(1000);
});
