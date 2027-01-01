import { hubRemaining } from './offline/hub/paymentBalance';
import type { Ticket } from '../../lib/pos';
import { applyOptimistic, movedTicket, type PendingOp } from './ticketModel';
import { fromHubTicket, hubView } from './offline/hub/adapt';
import type { OutboxEntry } from './offline/outbox';

import { expect, it } from 'vitest';
import type { SalePackage } from '../../lib/pos';
import { ITEM_CAY, ITEM_TOST, pkg } from './offlineTestKit';
import { itemGroups } from '../../lib/posOptions';
import { DEFAULT_SETTINGS } from '../../lib/posFloor';
import { ticketPrices, ticketRates, ticketRules } from './ticketPrices';

const menu: SalePackage = {
  ...pkg,
  optionGroups: [{
    id: 'boy', name: 'Boy', prompt: null, kind: 'PORTION', minSelect: 1, maxSelect: 1, allowRepeat: false,
    options: [{ id: 'kucuk', name: 'Küçük', priceDelta: -100, isDefault: true }],
  }],
  areaPrices: [{ name: 'Teras', areaIds: ['a'], prices: [
    { target: 'item:' + ITEM_CAY, price: 2000 }, { target: 'option:kucuk', price: -300 },
  ] }],
  typePrices: [{ name: 'Üye', orderTypes: ['Üye'], prices: [
    { target: 'item:' + ITEM_TOST, price: 0 }, { target: 'option:kucuk', price: 0 },
  ] }],
};

it('tür fiyatı yalnız listedeki hedefi ezer, sıfır ve eksi fark korunur', () => {
  const terrace = ticketPrices(menu, 'a');
  const member = ticketPrices(menu, 'a', 'Üye');
  expect(terrace.optionGroups[0].options[0].priceDelta).toBe(-300);
  expect(member.optionGroups[0].options[0].priceDelta).toBe(0);
  expect(member.items.find(i => i.id === ITEM_CAY)?.price).toBe(2000);
  expect(member.items.find(i => i.id === ITEM_TOST)?.price).toBe(0);
  expect(menu.optionGroups[0].options[0].priceDelta).toBe(-100);
  expect(ticketPrices(menu, 'b')).toBe(menu);
  expect(ticketPrices(pkg, 'a', 'Üye')).toBe(pkg);
});

it('kesintide tür değişikliği yalnız sonraki ürünü fiyatlandırır ve diğer kasaya ulaşır', () => {
  const items = new Map(menu.items.map(i => [i.id, i]));
  const groups = new Map(menu.optionGroups.map(g => [g.id, g]));
  const base = { id: 't', version: 1, status: 'OPEN', lines: [], payments: [], paid: 0, total: 0, orderType: 'TAKEAWAY' } as unknown as Ticket;
  const ops: PendingOp[] = [
    { opId: 'ilk', cmd: { type: 'ADD_ITEM', menuItemId: ITEM_TOST } },
    { opId: 'tur', cmd: { type: 'SET_INFO', typeName: 'Üye' } },
    { opId: 'ikinci', cmd: { type: 'ADD_ITEM', menuItemId: ITEM_TOST } },
  ];
  const catalog = { menu };
  const guest = hubView({ ...base, orderTypeExempt: true }, [], () => undefined, { items, groups, catalog });
  expect(fromHubTicket(guest.ticket).orderTypeExempt).toBe(true);
  const view = applyOptimistic(base, ops, items, groups, undefined, catalog)!;
  expect(view.lines.map(l => l.unitPrice)).toEqual([6000, 0]);
  expect(view.total).toBe(6000);
  const entries = ops.map(op => ({ ...op, kind: 'COMMAND', ticketId: 't' })) as OutboxEntry[];
  const remote = fromHubTicket(hubView(base, entries, () => undefined, { items, groups, catalog }).ticket);
  expect(remote.typeName).toBe('Üye');
  expect(remote.lines.map(l => l.unitPrice)).toEqual([6000, 0]);
  expect(remote.total).toBe(6000);
  const reset = applyOptimistic(base, [...ops,
    { opId: 'reset', cmd: { type: 'SET_INFO', typeName: null } },
    { opId: 'son', cmd: { type: 'ADD_ITEM', menuItemId: ITEM_TOST } },
  ], items, groups, null, catalog)!;
  expect(reset.total).toBe(12000);
  expect(reset.typeName).toBeNull();
});

it.each([
  { areaId: undefined, typeName: null, total: 45002 },
  { areaId: 'a', typeName: null, total: 60002 },
  { areaId: 'a', typeName: 'Üye', total: 30002 },
])('1,5 boy kasada ve ana kasada aynı hesaplanır: $total kuruş', ({ areaId, typeName, total }) => {
  const source: SalePackage = {
    ...pkg,
    items: pkg.items.map(i => i.id === ITEM_CAY ? { ...i, price: 30001, groupIds: ['boy'] } : i),
    optionGroups: [{ ...menu.optionGroups[0], options: [
      { id: 'buyuk', name: 'Büyük', multiplier: 1.5, priceDelta: 15001, isDefault: false },
    ] }],
    areaPrices: [{ name: 'Teras', areaIds: ['a'], prices: [{ target: 'item:' + ITEM_CAY, price: 40001 }] }],
    typePrices: [{ name: 'Üye', orderTypes: ['Üye'], prices: [{ target: 'item:' + ITEM_CAY, price: 20001 }] }],
  };
  const base = { id: 't', version: 1, status: 'OPEN', lines: [], payments: [], paid: 0, total: 0,
    tableId: areaId ? 'masa' : null, orderType: 'DINE_IN', typeName } as unknown as Ticket;
  const cmd = { type: 'ADD_ITEM' as const, menuItemId: ITEM_CAY, options: [{ optionId: 'buyuk' }] };
  const items = new Map(source.items.map(i => [i.id, i]));
  const groups = new Map(source.optionGroups.map(g => [g.id, g]));
  const catalog = { menu: source, areaId };
  const local = applyOptimistic(base, [{ opId: 'bir', cmd }], items, groups, null, catalog)!;
  const entries = [{ opId: 'bir', kind: 'COMMAND', ticketId: 't', cmd }] as OutboxEntry[];
  const remote = hubView(base, entries, () => undefined, { items, groups, catalog }).ticket;
  expect(local.total).toBe(total);
  expect(remote.net).toBe(total);
  expect(hubRemaining(remote)).toBe(total);
});

it('ortak boyda sabit ek, sıfır ve eksili liste fiyatları her ürün için ayrı değerlendirilir', () => {
  const source: SalePackage = {
    ...pkg,
    items: pkg.items.map(i => ({ ...i, price: 30001, groupIds: ['boy'] })),
    optionGroups: [{ ...menu.optionGroups[0], options: [
      { id: 'buyuk', name: 'Büyük', multiplier: 1.5, priceDelta: 15026, isDefault: false },
    ] }],
    areaPrices: [{ name: 'Teras', areaIds: ['a'], prices: [{ target: 'item:' + ITEM_CAY, price: 40001 }] }],
    typePrices: [0, -30].map(price => ({ name: String(price), orderTypes: [String(price)], prices: [{ target: 'option:buyuk', price }] })),
  };
  const delta = (id: string, type?: string) => {
    const view = ticketPrices(source, 'a', type);
    const groups = new Map(view.optionGroups.map(g => [g.id, g]));
    return itemGroups(view.items.find(i => i.id === id)!, groups)[0].options[0].priceDelta;
  };
  expect(delta(ITEM_CAY)).toBe(20026);
  expect(delta(ITEM_TOST)).toBe(15026);
  expect(delta(ITEM_CAY, '0')).toBe(20001);
  expect(delta(ITEM_TOST, '-30')).toBe(14971);
  expect(source.optionGroups[0].options[0].priceDelta).toBe(15026);
});

it('ana kasa masa bölümünü bilmiyorsa varsayılan tutarla tahsilat açmaz', () => {
  const items = new Map(menu.items.map(i => [i.id, i]));
  const groups = new Map(menu.optionGroups.map(g => [g.id, g]));
  const base = { id: 't', version: 1, status: 'OPEN', lines: [], payments: [], paid: 0, total: 0,
    tableId: 'masa', orderType: 'DINE_IN' } as unknown as Ticket;
  const entries = [{ opId: 'cay', kind: 'COMMAND', ticketId: 't',
    cmd: { type: 'ADD_ITEM', menuItemId: ITEM_CAY } }] as OutboxEntry[];
  const result = (areaId?: string) => hubView(base, entries, () => undefined, { items, groups, catalog: { menu, areaId } });
  expect(result().ticket.priceIncomplete).toBe(true);
  expect(hubRemaining(result().ticket)).toBeNull();
  expect(result('a').ticket.net).toBe(2000);
  expect(hubRemaining(result('a').ticket)).toBe(2000);
});

it('eski ana kasa türü bildirmemişse standart tür ile karıştırılmaz', () => {
  const ticket = { id: 't', version: 1, status: 'OPEN', lines: [], payments: [], paid: 0, total: 0, orderType: 'TAKEAWAY' } as unknown as Ticket;
  const current = hubView(ticket, [], () => undefined).ticket;
  expect(current.typeName).toBeNull();
  const old = { ...current };
  delete old.typeName;
  expect(fromHubTicket(old).typeName).toBeUndefined();
  expect(fromHubTicket(old).hubTypeUnknown).toBe(true);
  expect(fromHubTicket(current).hubTypeUnknown).not.toBe(true);
});

it('taşımadan önceki ürün korunur, sonraki ürün yeni salon fiyatıyla iki kasada da görünür', () => {
  const base = { id: 't', version: 1, status: 'OPEN', lines: [], payments: [], paid: 0, total: 0,
    tableId: 'eski', tableName: 'Salon 1', orderType: 'DINE_IN' } as unknown as Ticket;
  const add = { type: 'ADD_ITEM' as const, menuItemId: ITEM_CAY };
  const ops: PendingOp[] = [{ opId: 'bir', cmd: add },
    { opId: 'iki', cmd: { type: 'MOVE_TABLE', fromTableId: 'eski', tableId: 'yeni' } },
    { opId: 'üç', cmd: add }];
  const items = new Map(menu.items.map(i => [i.id, i]));
  const groups = new Map(menu.optionGroups.map(g => [g.id, g]));
  const catalog = { menu, areaId: 'salon', locate: (id: string) => id === 'eski' ? { areaId: 'salon', areaName: 'Salon', tableName: 'Salon 1' } : id === 'yeni'
    ? { areaId: 'a', areaName: 'Teras', tableName: 'Teras 2' } : null };
  const local = applyOptimistic(base, ops, items, groups, undefined, catalog)!;
  const entries = ops.map(p => ({ ...p, kind: 'COMMAND', ticketId: 't' })) as OutboxEntry[];
  const remote = hubView(base, entries, () => undefined, { items, groups, catalog }).ticket;
  const total = items.get(ITEM_CAY)!.price + 2000;
  expect(local).toMatchObject({ tableId: 'yeni', tableName: 'Teras 2', total });
  expect(remote).toMatchObject({ tableId: 'yeni', label: 'Teras 2', net: total });
  expect(applyOptimistic(base, ops, items, groups, undefined, { menu, areaId: 'salon' })).toMatchObject({ localPriceIssue: 'INCOMPLETE' });
});

it.each([true, false])('hızlı satıştan masaya taşımada ilk fiyat korunur, masa menüsü mevcut: %s', available => {
  const base = { id: 'quick', version: 1, status: 'OPEN', lines: [], payments: [], total: 0,
    tableId: null, orderType: 'TAKEAWAY' } as unknown as Ticket;
  const add = { type: 'ADD_ITEM' as const, menuItemId: ITEM_CAY };
  const ops: PendingOp[] = [{ opId: 'q', cmd: add },
    { opId: 'move', cmd: { type: 'MOVE_TABLE', fromTableId: null, tableId: 'b' } },
    { opId: 'd', cmd: add }];
  const items = new Map(pkg.items.map(i => [i.id, i]));
  const groups = new Map(pkg.optionGroups.map(g => [g.id, g]));
  const dine = { ...pkg, items: pkg.items.map(i => i.id === ITEM_CAY ? { ...i, price: 2700 } : i) };
  const catalog = { menu: pkg, byChannel: (table: boolean) => !table ? pkg : available ? dine : undefined,
    locate: () => ({ areaId: 'bahce', areaName: 'Bahçe', tableName: 'B' }) };
  const local = applyOptimistic(base, ops, items, groups, undefined, catalog)!;
  const entries = ops.map(p => ({ ...p, kind: 'COMMAND', ticketId: 'quick' })) as OutboxEntry[];
  const remote = hubView(base, entries, () => undefined, { items, groups, catalog }).ticket;
  expect(local.orderType).toBe('DINE_IN');
  expect(remote.tableId).toBe('b');
  if (!available) {
    expect(local.localPriceIssue).toBe('INCOMPLETE');
    expect(hubRemaining(remote)).toBeNull();
    return;
  }
  expect(local.lines.map(l => l.total)).toEqual([1500, 2700]);
  // Ekran yeni kanala geçince de ilk satır yeniden fiyatlanmamalı.
  const switched = applyOptimistic(base, ops, new Map(dine.items.map(i => [i.id, i])), groups, undefined,
    { ...catalog, menu: dine });
  expect(switched?.total).toBe(4200);
  expect(remote.net).toBe(4200);
  expect(hubRemaining(remote)).toBe(4200);
});

it.each([true, false])('masa menüsüne özel üründe iki kasa kısmi ödeme sonrası aynı kalanı görür (ürün var: %s)', available => {
  const base = { id: 'q', version: 1, status: 'OPEN', lines: [], payments: [], paidTotal: 0, total: 0,
    tableId: null, orderType: 'TAKEAWAY' } as unknown as Ticket;
  const quick = { ...pkg, items: pkg.items.filter(i => i.id === ITEM_CAY) };
  const dine = { ...pkg, items: pkg.items.filter(i => available && i.id === ITEM_TOST) };
  const catalog = { menu: quick, byChannel: (table: boolean) => table ? dine : quick,
    locate: () => ({ areaId: 'a', areaName: 'Salon', tableName: 'Masa 3' }) };
  const items = new Map(quick.items.map(i => [i.id, i]));
  const groups = new Map(quick.optionGroups.map(g => [g.id, g]));
  const ops: PendingOp[] = [
    { opId: 'ilk', outbox: true, cmd: { type: 'ADD_ITEM', menuItemId: ITEM_CAY, quantity: 1 } },
    { opId: 'masa', outbox: true, cmd: { type: 'MOVE_TABLE', fromTableId: null, tableId: '3' } },
    { opId: 'tost', outbox: true, cmd: { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 } },
    { opId: 'pay', outbox: true, cmd: { type: 'PAY', paymentMethodId: 'nakit', mode: 'AMOUNT', amount: 2500, expectedRemaining: 7500 } },
  ];
  const entries = ops.map(p => ({ ...p, kind: 'COMMAND', ticketId: 'q' })) as OutboxEntry[];
  const local = applyOptimistic(base, ops, items, groups, undefined, catalog)!;
  const shared = hubView(base, entries, () => undefined, { items, groups, catalog }).ticket;
  if (!available) {
    expect(local.localPriceIssue).toBe('INCOMPLETE');
    expect(hubRemaining(shared)).toBeNull();
    return;
  }
  expect(local).toMatchObject({ total: 7500, paidTotal: 2500, remaining: 5000 });
  expect(shared.lines.map(l => l.total)).toEqual([1500, 6000]);
  expect(hubRemaining(shared)).toBe(5000);
  const after = [...ops, { ...ops[2], opId: 'ikinci-tost' }];
  const current = applyOptimistic(base, after, items, groups, undefined, catalog)!;
  const queue = after.map(p => ({ ...p, kind: 'COMMAND', ticketId: 'q' })) as OutboxEntry[];
  const next = hubView(base, queue, () => undefined, { items, groups, catalog }).ticket;
  expect(current).toMatchObject({ total: 13500, paidTotal: 2500, remaining: 11000 });
  expect(hubRemaining(next)).toBe(11000);
});

it('bölüm belirlenmeden döviz sunmaz, ortak kur listesini değiştirmez', () => {
  const currencyRates = [{ code: 'EUR', rate: 40 }, { code: 'USD', rate: 35 }];
  const menu = { ...pkg, currencyRates, centerCurrencies: { terminal: ['EUR'], areas: [{ areaId: 'a', codes: ['USD'] }] } };
  expect(ticketRates(menu, true)).toEqual([]);
  expect(ticketRates(menu, true, 'a')).toEqual([{ code: 'EUR', rate: 40 }]);
  expect(ticketRates(menu, false)).toEqual([{ code: 'USD', rate: 35 }]);
  expect(ticketRates({ ...pkg, currencyRates }, true)).toEqual(currencyRates);
  expect(ticketRates(null, false)).toBeUndefined();
  expect(menu.currencyRates).toHaveLength(2);
});

it('gelir merkezinin adisyon kuralı kasa ayarının önüne geçer; kişi sayısı zorunluysa sorulur', () => {
  const till = { ...DEFAULT_SETTINGS, askGuestCount: false, guestCountRequired: false, askCustomerName: true };
  const menu: SalePackage = { ...pkg, centerRules: { terminal: { orderTypeRequired: true }, areas: [{ areaId: 'a', rules: { guestCountRequired: true, askCustomerName: false } }] } };
  expect(ticketRules(menu, till, 'a')).toEqual({ ...till, askGuestCount: true, guestCountRequired: true, askCustomerName: false });
  // Merkezi olmayan bölüm ve masasız satış cihazın merkezine bakar.
  expect(ticketRules(menu, till, 'b')).toEqual({ ...till, orderTypeRequired: true });
  expect(ticketRules(menu, till)).toEqual({ ...till, orderTypeRequired: true });
  expect(ticketRules(pkg, till, 'a')).toEqual(till);
  // Başka merkezin kasasında açılmış adisyonun kendi kuralı, kuralsızsa boşu geçer.
  expect(ticketRules(menu, till, undefined, {})).toEqual(till);
  expect(ticketRules(pkg, till, undefined, { orderTypeRequired: true })).toEqual({ ...till, orderTypeRequired: true });
  expect(ticketRules(null, till, 'a')).toEqual(till);
});

it('gelir merkezinin KDV oranı bölüme, bölümde yoksa cihaza göre geçer; tutar ve ortak paket değişmez', () => {
  const taxed: SalePackage = {
    ...pkg,
    items: [
      ...pkg.items.map(i => (i.id === ITEM_TOST ? { ...i, categoryId: 'yemek' } : i)),
      { ...pkg.items[0], id: 'menu', categoryId: 'c1', kind: 'SET', taxRateBp: 1000, slots: [{ id: 's', name: 'İçecek', prompt: null, minSelect: 1, maxSelect: 1, allowRepeat: false, alternativeGroup: null,
        components: [{ menuItemId: ITEM_CAY, name: 'Çay', listPrice: 0, priceDelta: 0, isDefault: true, taxRateBp: 1000, groupIds: [] }] }] },
    ],
    centerTaxes: { terminal: { yemek: 100 }, areas: [{ areaId: 'a', rates: { c1: 2000 } }] },
  };
  const rates = (areaId?: string) => Object.fromEntries(ticketPrices(taxed, areaId).items.map(i => [i.id, i.taxRateBp]));
  expect(rates('a')).toEqual({ [ITEM_CAY]: 2000, [ITEM_TOST]: 1000, menu: 1000 });
  expect(rates('b')).toEqual({ [ITEM_CAY]: 1000, [ITEM_TOST]: 100, menu: 1000 });
  expect(rates()).toEqual(rates('b'));
  const terrace = ticketPrices(taxed, 'a').items;
  expect(terrace.find(i => i.id === 'menu')?.slots?.[0].components[0].taxRateBp).toBe(2000);
  expect(terrace.map(i => i.price)).toEqual(taxed.items.map(i => i.price));
  expect(taxed.items[0].taxRateBp).toBe(1000);

  // Ana kasa başka kasanın masasını kendi menüsünden hesaplarken de oran masanın bölümünden gelir.
  const add: PendingOp = { opId: '00000000-0000-4000-8000-000000000001', cmd: { type: 'ADD_ITEM', menuItemId: ITEM_CAY } } as PendingOp;
  const view = applyOptimistic({ id: 't', tableId: 'm1', orderType: 'DINE_IN', status: 'OPEN', lines: [], total: 0, remaining: 0 } as unknown as Ticket, [add],
    new Map(taxed.items.map(i => [i.id, i])), new Map(), null, { menu: taxed, locate: () => ({ areaId: 'a', areaName: 'Bahçe', tableName: 'B1' }) });
  expect(view?.lines[0].taxRateBp).toBe(2000);
});

it('kesintide taşınan adisyon eski merkezin kuralını yanında götürmez', () => {
  const base = { id: 't', tableId: 'eski', centerRules: { orderTypeRequired: true } } as unknown as Ticket;
  const moved = movedTicket(base, { type: 'MOVE_TABLE', tableId: 'yeni', fromTableId: 'eski' });
  expect(moved.tableId).toBe('yeni');
  expect(moved.centerRules).toBeUndefined();
});
