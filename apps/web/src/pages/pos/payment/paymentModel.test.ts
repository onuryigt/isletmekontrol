import { describe, expect, it } from 'vitest';

import { refundShare } from './RefundDialog';
import type { TicketLine, TicketPayment } from '../../../lib/pos';
import {
  amountsOf,
  amountText,
  cashChange,
  equalSplitOf,
  exceedsRemaining,
  fastMethods,
  fKeyMap,
  keypadInput,
  type KeypadKey,
  lineSelectionAmount,
  lineUnpaid,
  type Method,
  methodStates,
  parseSplitCount,
  partialCash,
  paymentQr,
  payCan,
  payIntent,
  selectAllUnpaid,
  selectionTotal,
  splitDirect,
  splitPlan,
  splitShare,
  exceededTipLimit,
  tipFromPercent,
  toggleLine,
} from './paymentModel';

const line = (o: Partial<TicketLine>): TicketLine => ({
  id: 'l1', menuItemId: null, kind: 'ITEM', name: 'Çay', code: null, categoryName: null, unitPrice: 1500, quantity: 1, total: 1500, taxRateBp: 1000, addedByName: 'A', note: null, configKey: null, children: [],
  displayUnitPrice: 1500, displayTotal: 1500, ...o,
});

const type = (keys: KeypadKey[], fresh = false) => keys.reduce((t, k, i) => keypadInput(t, k, fresh && i === 0), fresh ? '150' : '');

describe('1/n bölme (kuruş)', () => {
  it('1000,00 / 3 → 333,33 + 333,33 + 333,34; toplam her zaman kalana eşit', () => {
    expect(splitPlan(100_000, 3)).toEqual([33_333, 33_333, 33_334]);
    expect(splitShare(100_000, 3)).toBe(33_333);
    expect(splitShare(66_667, 2)).toBe(33_333);
    expect(splitShare(33_334, 1)).toBe(33_334);
    for (const [r, n] of [[1, 3], [99_999, 7], [12_345, 999], [10, 2]] as const) {
      const plan = splitPlan(r, n);
      expect(plan.reduce((a, b) => a + b, 0)).toBe(r);
      expect(plan).toHaveLength(n);
    }
  });

  it('kişi sayısı 2–999; 1 ve 1000 reddedilir', () => {
    expect(parseSplitCount('2')).toEqual({ parts: 2 });
    expect(parseSplitCount('999')).toEqual({ parts: 999 });
    expect(parseSplitCount('1')).toEqual({ error: 'En az 2 kişiye bölünür.' });
    expect(parseSplitCount('1000')).toEqual({ error: 'En çok 999 kişiye bölünür.' });
    expect('error' in parseSplitCount('')).toBe(true);
    expect('error' in parseSplitCount('3a')).toBe(true);
  });

  it('süren bölme: sunucunun payı, kişi no; yoksa null', () => {
    expect(equalSplitOf({ split: { mode: 'EQUAL', parts: 3, paidParts: 1, nextShare: 33_333 } }, 66_667)).toEqual({ parts: 3, paidParts: 1, person: 2, share: 33_333 });
    expect(equalSplitOf({ split: null }, 100)).toBeNull();
  });
});

describe('tuş takımı', () => {
  it('rakam, 00, virgül, iki ondalık, sil, temizle', () => {
    expect(type(['1', '5', '2', ',', '5'])).toBe('152,5');
    expect(type(['1', '5', '2', ',', '5', '0', '9'])).toBe('152,50');
    expect(type([',', '5'])).toBe('0,5');
    expect(type(['0', '0', '7'])).toBe('7');
    expect(type(['1', '00'])).toBe('100');
    expect(type(['1', ',', ','])).toBe('1,');
    expect(type(['1', '2', 'back'])).toBe('1');
    expect(type(['1', '2', 'clear'])).toBe('');
    expect(type(['9', '9', '9', '9', '9', '9', '9', '9'])).toBe('9999999');
  });

  it('önceden dolu (kalan) alanda ilk rakam içeriği değiştirir', () => {
    expect(type(['5', '0'], true)).toBe('50');
    expect(keypadInput('150', 'back', true)).toBe('');
    expect(amountText(15_000)).toBe('150');
    expect(amountText(15_050)).toBe('150,50');
  });
});

describe('bahşiş, para üstü, eksik nakit', () => {
  it('yüzde bahşiş kuruşa yuvarlanır', () => {
    expect(tipFromPercent(15_050, 10)).toBe(1505);
    expect(tipFromPercent(999, 15)).toBe(149);
    expect(tipFromPercent(2250, 5)).toBe(112);
    expect(tipFromPercent(0, 10)).toBe(0);
  });

  it('para üstü bahşişi de karşılar; eksikse eksik tutar', () => {
    expect(cashChange(20_000, 15_250)).toEqual({ change: 4750, short: 0 });
    expect(cashChange(20_000, 15_000, 1500)).toEqual({ change: 3500, short: 0 });
    expect(cashChange(10_000, 15_000)).toEqual({ change: 0, short: 5000 });
  });

  it('eksik nakit tutar bazlı ödemede kısmi ödeme olur; kalem/bölmede olmaz', () => {
    expect(partialCash(5000, 7500, 7500, 'FULL')).toEqual({ amount: 5000, leftAfter: 2500 });
    expect(partialCash(5000, 7500, 9000, 'AMOUNT')).toEqual({ amount: 5000, leftAfter: 4000 });
    expect(partialCash(5000, 7500, 7500, 'ITEMS')).toBeNull();
    expect(partialCash(5000, 7500, 7500, 'SPLIT')).toBeNull();
    expect(partialCash(8000, 7500, 7500, 'FULL')).toBeNull();
  });

  it('fazla tutar istemcide engellenir', () => {
    expect(exceedsRemaining(10_001, 10_000)).toBe(true);
    expect(exceedsRemaining(10_000, 10_000)).toBe(false);
  });
});

describe('kalem bazlı seçim', () => {
  const tost = line({ id: 'tost', name: 'Tost', quantity: 3, displayTotal: 10_000, netTotal: 10_000 });
  const cay = line({ id: 'cay', quantity: 2, displayTotal: 3000, paidQuantity: 2, paidAmount: 3000, unpaidNet: 0 });

  it('ödenmemiş adet ve net; son adet kalan kuruşu alır', () => {
    const u = lineUnpaid(tost);
    expect(u).toEqual({ quantity: 3, net: 10_000, paid: false });
    expect(lineSelectionAmount(u, 1)).toBe(3333);
    expect(lineSelectionAmount(u, 2)).toBe(6667);
    expect(lineSelectionAmount(u, 3)).toBe(10_000);
    expect(lineUnpaid(line({ quantity: 3, displayTotal: 9000, paidQuantity: 1, paidAmount: 3000 }))).toEqual({ quantity: 2, net: 6000, paid: false });
  });

  it('ödenmiş kalem seçilemez; "Tümünü seç" yalnız ödenmemişler', () => {
    expect(lineUnpaid(cay).paid).toBe(true);
    expect(toggleLine(new Map(), cay).size).toBe(0);
    expect([...selectAllUnpaid([tost, cay]).entries()]).toEqual([['tost', 3]]);
    expect(selectionTotal([tost, cay], new Map([['tost', 2]]))).toBe(6667);
  });

  it('ödeme biçimi: kalem → ITEMS, bölme payı → SPLIT, kalanın tamamı → FULL, aksi AMOUNT', () => {
    const lines = [tost];
    expect(payIntent({ remaining: 10_000, amount: null, selection: new Map([['tost', 1]]), lines, splitShare: null })).toEqual({ mode: 'ITEMS', amount: 3333, lines: [{ lineId: 'tost', quantity: 1 }] });
    expect(payIntent({ remaining: 10_000, amount: 5000, selection: new Map(), lines, splitShare: 5000 })).toEqual({ mode: 'SPLIT', amount: 5000 });
    expect(payIntent({ remaining: 10_000, amount: null, selection: new Map(), lines, splitShare: null })).toEqual({ mode: 'FULL', amount: 10_000 });
    expect(payIntent({ remaining: 10_000, amount: 2500, selection: new Map(), lines, splitShare: null })).toEqual({ mode: 'AMOUNT', amount: 2500 });
  });

  it('özet: kalan = toplam − ödenen − bekleyen', () => {
    expect(amountsOf({ total: 10_000, paidTotal: 3000, pendingTotal: 2000, remaining: undefined, tipTotal: 0 })).toEqual({ total: 10_000, paid: 3000, pending: 2000, remaining: 5000, tip: 0 });
    expect(amountsOf({ total: 10_000, paidTotal: 0, remaining: 4000 }).remaining).toBe(4000);
  });
});

describe('yöntemler ve kısayollar', () => {
  const m = (o: Partial<Method>): Method => ({ id: o.kind ?? 'x', kind: 'OTHER', name: 'X', ...o });
  it('bahşiş tavanı kesirli kuruşu aşağı yuvarlar, sınır dahil ve eski yöntem serbest', () => {
    const card = m({ allowTip: true, tipMaxPercent: 15 });
    expect(exceededTipLimit(card, 999, 149)).toBeNull();
    expect(exceededTipLimit(card, 999, 150)).toBe(149);
    expect(exceededTipLimit(card, 1, 1)).toBe(0);
    expect(exceededTipLimit(m({ allowTip: true }), 999, 150)).toBeNull();
  });

  const cash = m({ id: 'cash', kind: 'CASH', name: 'Nakit', fastPayment: true });
  const card = m({ id: 'card', kind: 'CARD', name: 'Kart', fastPayment: true });
  const meal = m({ id: 'meal', kind: 'MEAL_CARD', name: 'Multinet', shortcutKey: 'F5', fastPayment: false });
  const unpaid = m({ id: 'unpaid', kind: 'UNPAID', name: 'Ödenmez' });
  const account = m({ id: 'acc', kind: 'ACCOUNT', name: 'Cari' });
  const loyalty = m({ id: 'loy', kind: 'LOYALTY', name: 'Puan' });
  const noLoyalty = m({ id: 'yemek', kind: 'MEAL_CARD', name: 'Sodexo', loyaltyAllowed: false });

  it('F-tuşları: yöntemin tuşu önce, F8 nakit / F9 kart varsayılan; ayrılmış tuşlar atlanır', () => {
    const map = fKeyMap([cash, card, meal, m({ id: 'bad', kind: 'OTHER', name: 'Y', shortcutKey: 'F2' })]);
    expect(map.get('F5')?.id).toBe('meal');
    expect(map.get('F8')?.id).toBe('cash');
    expect(map.get('F9')?.id).toBe('card');
    expect(map.has('F2')).toBe(false);
    const own = fKeyMap([{ ...cash, shortcutKey: 'F1' }, card]);
    expect(own.get('F1')?.id).toBe('cash');
    expect(own.has('F8')).toBe(false);
  });

  it('görünürlük: Ödenmez yetkiyle, Cari açıkken, Sadakat müşteriyle; sadakatli adisyonda izinsiz yöntem pasif', () => {
    const all = [cash, unpaid, account, loyalty, noLoyalty];
    const none = payCan(null);
    expect(methodStates(all, { can: none, hasCustomer: false, loyaltyTicket: false }).map((s) => s.method.id)).toEqual(['cash', 'yemek']);
    const yes = { ...none, unpaid: true, accountsEnabled: true };
    const st = methodStates(all, { can: yes, hasCustomer: true, loyaltyTicket: true });
    expect(st.map((s) => s.method.id)).toEqual(['cash', 'unpaid', 'acc', 'loy', 'yemek']);
    expect(st.find((s) => s.method.id === 'yemek')!.disabled).toMatch(/Sadakat/);
  });

  it('≤4 doğrudan, fazlası ilk 3 + diğer; hızlı ödeme yalnız işaretliler (eski pakette hepsi)', () => {
    expect(splitDirect([1, 2, 3, 4])).toEqual({ direct: [1, 2, 3, 4], more: [] });
    expect(splitDirect([1, 2, 3, 4, 5])).toEqual({ direct: [1, 2, 3], more: [4, 5] });
    expect(fastMethods([cash, card, meal], { fastPayment: true }).map((x) => x.id)).toEqual(['cash', 'card']);
    expect(fastMethods([cash, card], { fastPayment: false })).toEqual([]);
    const legacy = [m({ id: 'a', kind: 'CASH', name: 'Nakit' }), m({ id: 'b', kind: 'CARD', name: 'Kart' })];
    expect(fastMethods(legacy, { fastPayment: false })).toHaveLength(2);
  });
});

it('kuponlu kalemde ödeme ve iade önizlemesi sunucunun yuvarlamasını izler', () => {
  const l = line({ quantity: 3, netAfterDiscounts: 23302, netTotal: 27003, unpaidNet: 23302 });
  expect(lineSelectionAmount(lineUnpaid(l), 2)).toBe(15535);
  expect(refundShare(l, 2)).toBe(15535);
  expect(refundShare({ ...l, refundedQuantity: 2 }, 1, 15535)).toBe(7767);
});

it('ödeme karekodu ilk isteğin süre sınırında veya ödeme sonuçlanınca gizlenir', () => {
  const end = '2031-06-20T13:00:00.000Z';
  const p: TicketPayment = { id: 'p', kind: 'MOBILE', name: 'Deneme', amount: 100, tendered: null, change: 0, status: 'PENDING', source: 'QR', qrSvg: '<svg />', qrExpiresAt: end, createdAt: end, takenByName: 'Kasa' };
  expect(paymentQr(p, Date.parse(end) - 1)?.image).toContain('data:image/svg+xml');
  expect(paymentQr(p, Date.parse(end))).toBeUndefined();
  expect(paymentQr({ ...p, status: 'FAILED' }, Date.parse(end) - 1)).toBeUndefined();
});
