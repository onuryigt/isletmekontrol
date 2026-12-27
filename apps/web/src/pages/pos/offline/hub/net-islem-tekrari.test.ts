import { expect, it } from 'vitest';
import { fromHubTicket, hubView } from './adapt';
import { HubMirror } from './client';
import { checkedView } from './paymentBalance';
import { groups, items, opId, pending, queue, rulesOf, serverTicket, tills, type Op } from './sunucuModeli';

const at = '2026-12-21T15:30:00Z';
const price = rulesOf([]);
const tea = { id: 'line', item: 'cay', unit: 2000, qty: 3, tax: 1000, at };
const pay: Op = { at, cmd: { type: 'PAY', paymentMethodId: 'cash', amount: 3500, mode: 'AMOUNT', expectedRemaining: 6000 } };
const add: Op = { at, cmd: { type: 'ADD_ITEM', menuItemId: 'cay', quantity: 1 } };
const paid = { ...serverTicket([tea], { paid: 3500 }), appliedOps: [opId(0)] };

it('yanıt kaybolunca 35 TL tahsilat ikinci kez eklenmez, iki kasada da 25 TL kalır', () => {
  const t = tills(paid, [pay], price);
  for (const v of [t.own, t.second, t.secondOwn]) expect(v).toMatchObject({ paidTotal: 3500, remaining: 2500 });
  expect(t.hub.ticket).toMatchObject({ paid: 3500, remaining: 2500, appliedOps: paid.appliedOps });
});

it('ana kasa eşitlediğinde ikinci kasanın henüz silinmeyen ürünü yeniden sayılmaz', () => {
  const t = tills({ ...paid, paidTotal: 0, remaining: 6000 }, [add, add], price);
  for (const v of [t.own, t.second, t.secondOwn]) expect(v.total).toBe(8000);
});

it('ana kasanın kesin bakiyesi gelince ikinci kasa kuyruktaki tahsilatı yeniden eklemez', () => {
  const ticket = { ...hubView(paid, [], () => undefined).ticket, appliedOps: paid.appliedOps };
  const check = { ticket, boot: 'boot', stateVersion: 1, localTotal: 6000 };
  const v = checkedView(serverTicket([tea]), pending([pay]), items, groups, check, new HubMirror(), price);
  expect(v).toMatchObject({ paidTotal: 3500, remaining: 2500 });
});

it('menü yüklenmese bile sunucuda uygulanan işlem yayın sırasında ayıklanır', () => {
  expect(hubView(paid, queue([pay]), () => undefined).ticket.paid).toBe(3500);
});

it('eski sunucuda eşit tutarlı farklı tahsilatlar birbirini silmez', () => {
  const v = hubView(serverTicket([{ ...tea, qty: 5 }], { paid: 3500 }), queue([pay]), () => undefined);
  expect(v.ticket.paid).toBe(7000);
});

it('büyük harfli yerel kimlik sunucunun küçük harfli kaydıyla aynı tahsilattır', () => {
  const id = 'ABCDEF00-0000-4000-8000-000000000000';
  const ticket = { ...paid, appliedOps: [id.toLowerCase()] };
  const entries = queue([pay]).map(entry => ({ ...entry, opId: id }));
  const view = hubView(ticket, entries, () => undefined).ticket;
  expect(view.paid).toBe(3500);
  expect(fromHubTicket({ ...view, paidOps: { [id]: 3500 } }, new Set([id]))).toMatchObject({ paidTotal: 3500 });
});
