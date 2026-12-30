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

it.each([true, false])('işlemleri bildirmeyen sunucuda belirsiz ürün diğer kasaya ikinci kez yansımaz (menü %s)', menu => {
  const base = { ...serverTicket([tea], { paid: 3500 }), version: 4, appliedOps: undefined };
  const pack = menu ? { items, groups, pricing: price } : undefined;
  const entry = { ...queue([add])[0], ticketId: base.id, maybeSent: true };
  for (const sentFrom of [undefined, { ticketId: base.id, version: 3 }]) {
    const h = hubView(base, [{ ...entry, sentFrom }], () => undefined, pack).ticket;
    expect(h.lines.reduce((sum, line) => sum + line.quantity, 0)).toBe(3);
    expect(h.priceIncomplete).toBe(true);
    expect(h.net).toBeUndefined();
    expect(h.remaining).toBeUndefined();
    expect(fromHubTicket(h).localPriceIssue).toBe('INCOMPLETE');
  }
});

it('ana kasa doğrulanmış işlemleri ayırır, henüz işlenmeyen çayı yalnız bir kez ekler', () => {
  const base = { ...serverTicket([tea], { paid: 3500 }), version: 4 };
  const entry = { ...queue([add])[0], ticketId: base.id, maybeSent: true };
  const publish = (appliedOps: string[] | undefined, version?: number) =>
    hubView({ ...base, appliedOps }, [{ ...entry, sentFrom: version == null ? undefined : { ticketId: base.id, version } }],
      () => undefined, { items, groups, pricing: price }).ticket;
  expect(publish([entry.opId])).toMatchObject({ net: 6000, remaining: 2500 });
  expect(publish([])).toMatchObject({ net: 8000, remaining: 4500 });
  expect(publish(undefined, 4)).toMatchObject({ net: 8000, remaining: 4500 });
});

const tipped: Op = { at, cmd: { type: 'PAY', paymentMethodId: 'cash', amount: 3500, tip: 350, mode: 'AMOUNT', expectedRemaining: 6000 } };

it('ikinci kasa ana kasada doğrulanmış bahşişi kuyruk tekrarında kaybetmez', () => {
  const t = tills({ ...paid, tipTotal: 350 }, [tipped], price);
  for (const v of [t.own, t.second, t.secondOwn]) expect(v).toMatchObject({ paidTotal: 3500, remaining: 2500, tipTotal: 350 });
  const check = { ticket: t.hub.ticket, boot: 'boot', stateVersion: 1, localTotal: 6000 };
  expect(checkedView(serverTicket([tea]), pending([tipped]), items, groups, check, new HubMirror(), price))
    .toMatchObject({ paidTotal: 3500, remaining: 2500, tipTotal: 350 });
});

it('kesintide kendi payını iki kez saymadan diğer kasanın bahşişini de gösterir', () => {
  const base = { ...serverTicket([tea], { paid: 500 }), tipTotal: 75 };
  const tipped: Op = { at, cmd: { type: 'PAY', paymentMethodId: 'cash', amount: 3500, tip: 350, mode: 'AMOUNT', expectedRemaining: 5500 } };
  const t = tills(base, [tipped], price);
  const direct = hubView(base, queue([tipped]), () => undefined).ticket;
  for (const v of [t.own, t.second, t.secondOwn, fromHubTicket(direct)]) {
    expect(v).toMatchObject({ paidTotal: 4000, remaining: 2000, tipTotal: 425 });
  }
  const check = { ticket: t.hub.ticket, boot: 'boot', stateVersion: 1, localTotal: 6000 };
  expect(checkedView(base, pending([tipped]), items, groups, check, new HubMirror(), price))
    .toMatchObject({ paidTotal: 4000, remaining: 2000, tipTotal: 425 });
});

it('iki cihaz ödeme aldıysa yalnız cihazın kendi payını özetten çıkarır', () => {
  const second: Op = { at, cmd: { type: 'PAY', paymentMethodId: 'cash', amount: 1000, tip: 50, mode: 'AMOUNT', expectedRemaining: 2500 } };
  const { ticket } = hubView(serverTicket([tea]), queue([tipped, second]), () => undefined);
  expect(fromHubTicket(ticket)).toMatchObject({ paidTotal: 4500, tipTotal: 400 });
  expect(fromHubTicket(ticket, new Set([opId(0)]))).toMatchObject({ paidTotal: 1000, tipTotal: 50 });
  expect(fromHubTicket(ticket, new Set([opId(1)]))).toMatchObject({ paidTotal: 3500, tipTotal: 350 });
});

it('eski ana kasada yerel bahşişi korur, doğrulanmış sıfır geldiğinde temizler', () => {
  const base = { ...paid, tipTotal: 175 };
  const ticket = hubView(paid, [], () => undefined).ticket;
  const view = (confirmedTip?: number) => checkedView(base, [], items, groups,
    { ticket: { ...ticket, confirmedTip }, boot: 'boot', stateVersion: 1, localTotal: 6000 }, new HubMirror(), price);
  expect(view()?.tipTotal).toBe(175);
  expect(view(-5)?.tipTotal).toBe(175);
  expect(view(0)?.tipTotal).toBe(0);
});
